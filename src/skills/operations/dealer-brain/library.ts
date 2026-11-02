import { randomUUID } from 'node:crypto';
import type { AppContext } from '../../../app/context.ts';
import type { Dealer, DealerKnowledge, FactRef } from '../../../core/types.ts';
import { NotFoundError, PolicyError, ValidationError } from '../../../core/errors.ts';
import { getDealer } from './queries.ts';
import { dealerTz, isValidAt, isValidDateValue, matchKey } from './shared.ts';

export interface KnowledgeDocument {
  id: string;
  document_id: string;
  version: number;
  scope: 'brand' | 'store';
  brand: string;
  model: string | null;
  model_year: number | null;
  trim: string | null;
  region: string | null;
  topic: string;
  title: string;
  content: string;
  source: string;
  source_locator: string;
  valid_from: string | null;
  valid_until: string | null;
  status: 'draft' | 'published' | 'archived';
  reviewed_by: string | null;
  reviewed_at: string | null;
}

export type KnowledgeDocumentInput = Pick<KnowledgeDocument,
  'scope' | 'brand' | 'topic' | 'title' | 'content' | 'source' | 'source_locator'
> & Partial<Pick<KnowledgeDocument,
  'model' | 'model_year' | 'trim' | 'region' | 'valid_from' | 'valid_until'
>> & { document_id?: string; expected_version?: number };

export interface KnowledgeQuery {
  text: string;
  brand?: string;
  model?: string;
  model_year?: number;
  trim?: string;
  region?: string;
  topic?: string;
}

export interface KnowledgeRetrieval {
  status: 'answered' | 'missing' | 'conflict' | 'clarify';
  text: string;
  facts: FactRef[];
  documents: KnowledgeDocument[];
  missing: string[];
  conflicts: string[];
}

const TOPIC_KEYS = ['store_policy', 'business_hours', 'appointment_process'];
/** Canonical identifiers also repair the normalized identifiers written by older revisions. */
export function knowledgeTopicKey(topic: string): string {
  const key = matchKey(topic);
  return TOPIC_KEYS.find(topic => matchKey(topic) === key) ?? key;
}

const official = /^(configuration|warranty|spec|配置|质保|保修)$/i;
const operational = /^(store|store_policy|business_hours|service|delivery|appointment_process|门店|营业时间|交付|预约流程|门店政策)$/i;
export function libraryDocument(row: DealerKnowledge): KnowledgeDocument | null {
  if (!Object.hasOwn(row.data, 'library')) return null;
  const meta = row.data.library as KnowledgeDocument;
  if (!meta || typeof meta !== 'object' || !['brand', 'store'].includes(meta.scope) || !['draft', 'published', 'archived'].includes(meta.status)) return null;
  return {
    ...meta,
    topic: knowledgeTopicKey(meta.topic),
    id: row.id,
    title: row.title,
    content: row.content,
    source: row.source,
    valid_from: row.valid_from,
    valid_until: row.valid_until,
  };
}
export function libraryAccessible(row: DealerKnowledge, dealer: Dealer): boolean {
  if (!Object.hasOwn(row.data, 'library')) return row.group_id === dealer.group_id && (row.dealer_id === null || row.dealer_id === dealer.id);
  const d = libraryDocument(row);
  return !!d && row.group_id === dealer.group_id && dealer.brands.some(b => matchKey(b) === matchKey(d.brand)) && (d.scope === 'brand' ? row.dealer_id === null : row.dealer_id === dealer.id);
}
export function libraryActive(row: DealerKnowledge, dealer: Dealer): boolean {
  if (!Object.hasOwn(row.data, 'library')) return true;
  const d = libraryDocument(row);
  return libraryAccessible(row, dealer) && d?.status === 'published' && !!d.reviewed_by && !!d.reviewed_at && (!official.test(d.topic) || d.scope === 'brand') && (!operational.test(d.topic) || d.scope === 'store');
}
export function listKnowledgeDocuments(ctx: AppContext, dealerId: string): KnowledgeDocument[] {
  const dealer = getDealer(ctx, dealerId);
  return ctx.db.table('dealer_knowledge').findMany({ group_id: dealer.group_id }).filter(r => libraryAccessible(r, dealer)).flatMap(r => { const d = libraryDocument(r); return d ? [d] : []; }).sort((a, b) => a.document_id.localeCompare(b.document_id) || b.version-a.version);
}
function required(value: unknown, key: string): asserts value is string {
  if (typeof value !== 'string' || !value.trim()) throw new ValidationError(key, 'required');
}
export function saveKnowledgeDocument(ctx: AppContext, dealerId: string, input: KnowledgeDocumentInput, actor: string): KnowledgeDocument {
  const dealer = getDealer(ctx, dealerId);
  for (const key of ['brand','topic','title','content','source','source_locator'] as const) required(input[key], key);
  required(actor, 'actor');
  if (!['brand','store'].includes(input.scope) || !dealer.brands.some(b => matchKey(b) === matchKey(input.brand))) throw new ValidationError('scope', '品牌或范围无权限');
  for (const key of ['model','trim','region'] as const) if (input[key] != null) required(input[key], key);
  if (input.model_year != null && (!Number.isInteger(input.model_year) || input.model_year < 1900 || input.model_year > 2200)) throw new ValidationError('model_year', 'invalid year');
  for (const key of ['valid_from','valid_until'] as const) if (input[key] != null && !isValidDateValue(input[key])) throw new ValidationError(key, 'invalid date');
  if (input.valid_from && input.valid_until && input.valid_from > input.valid_until) throw new ValidationError('valid_until', 'before valid_from');
  return ctx.db.tx(() => {
    const history = input.document_id ? listKnowledgeDocuments(ctx, dealerId).filter(d => d.document_id === input.document_id) : [];
    if (input.document_id && !history.length) throw new NotFoundError('knowledge document', input.document_id);
    const latest = history[0];
    if (latest && input.expected_version !== latest.version) throw new PolicyError('knowledge_version_conflict', '知识已更新，请重新加载');
    if (latest && (latest.scope !== input.scope || matchKey(latest.brand) !== matchKey(input.brand))) throw new ValidationError('scope', 'revision cannot change scope or brand');
    const id = randomUUID();
    const d: KnowledgeDocument = {
      id,
      document_id: latest?.document_id ?? randomUUID(),
      version: (latest?.version ?? 0)+1,
      scope: input.scope,
      brand: input.brand.trim(),
      model: input.model ?? null,
      model_year: input.model_year ?? null,
      trim: input.trim ?? null,
      region: input.region ?? null,
      topic: knowledgeTopicKey(input.topic),
      title: input.title,
      content: input.content,
      source: input.source,
      source_locator: input.source_locator,
      valid_from: input.valid_from ?? null,
      valid_until: input.valid_until ?? null,
      status: 'draft',
      reviewed_by: null,
      reviewed_at: null,
    };
    ctx.db.table('dealer_knowledge').insert({
      id,
      group_id: dealer.group_id,
      dealer_id: d.scope === 'brand' ? null : dealerId,
      category: 'faq',
      key: `library:${id}`,
      title: d.title,
      content: d.content,
      source: d.source,
      valid_from: d.valid_from,
      valid_until: d.valid_until,
      data: { library: d },
      updated_at: ctx.clock.now().toISOString(),
    });
    ctx.audit.event({ actor, action: 'knowledge.saved', entity_type: 'dealer_knowledge', entity_id: id, details: { dealer_id: dealerId, document_id: d.document_id, version: d.version } });
    return d;
  });
}
function transition(ctx: AppContext, dealerId: string, id: string, actor: string, status: 'published' | 'archived'): KnowledgeDocument {
  required(actor, 'actor');
  return ctx.db.tx(() => {
    const docs = listKnowledgeDocuments(ctx, dealerId);
    const d = docs.find(d => d.id === id);
    if (!d) throw new NotFoundError('knowledge document', id);
    if (status === 'published' && (d.status !== 'draft' || docs.some(x => x.document_id === d.document_id && x.version > d.version))) throw new PolicyError('knowledge_version_conflict', '只能发布最新草稿');
    if (status === 'published' && ((official.test(d.topic) && d.scope !== 'brand') || (operational.test(d.topic) && d.scope !== 'store'))) throw new ValidationError('scope', '该主题需要对应的品牌/门店权威来源');
    const write = (doc: KnowledgeDocument) => ctx.db.table('dealer_knowledge').update(doc.id, { data: { library: doc }, updated_at: ctx.clock.now().toISOString() });
    if (status === 'published') for (const old of docs) if (old.document_id === d.document_id && old.status === 'published') write({ ...old, status: 'archived' });
    const next = { ...d, status, ...(status === 'published' ? { reviewed_by: actor, reviewed_at: ctx.clock.now().toISOString() } : {}) };
    write(next);
    ctx.audit.event({ actor, action: `knowledge.${status}`, entity_type: 'dealer_knowledge', entity_id: id, details: { dealer_id: dealerId, document_id: d.document_id, version: d.version } });
    return next;
  });
}
export function publishKnowledgeDocument(ctx: AppContext, dealerId: string, id: string, actor: string): KnowledgeDocument {
  return transition(ctx, dealerId, id, actor, 'published');
}
export function archiveKnowledgeDocument(ctx: AppContext, dealerId: string, id: string, actor: string): KnowledgeDocument {
  return transition(ctx, dealerId, id, actor, 'archived');
}
function tokens(text: string): string[] { return (text.toLowerCase().match(/[a-z0-9]+|[\u4e00-\u9fff]{2,}/g) ?? []).flatMap(t => /^[\u4e00-\u9fff]+$/.test(t) ? Array.from({length:t.length-1},(_,i)=>t.slice(i,i+2)) : [t]).filter(t => !['the','a','an','is','of','and','what','how','please','tell','me','about','的','什么','怎么','请问','介绍','一下'].includes(t)); }
export function retrieveKnowledge(ctx: AppContext, dealerId: string, query: KnowledgeQuery): KnowledgeRetrieval {
  if (!query || typeof query !== 'object' || Array.isArray(query)) throw new ValidationError('query', 'expected object');
  required(query.text, 'query.text');
  if (query.topic !== undefined) required(query.topic, 'query.topic');
  const dealer = getDealer(ctx, dealerId);
  const out: KnowledgeRetrieval = { status: 'missing', text: '', facts: [], documents: [], missing: [], conflicts: [] };
  const terms = tokens(query.text);
  const appointmentIntent = /\b(?:appointment|booking|book|schedule|visit|slot)\b/i.test(query.text);
  const appointmentTime = /\b(?:today|tomorrow|tonight|now|monday|tuesday|wednesday|thursday|friday|saturday|sunday|(?:next|this)\s+(?:week|month|weekend)|\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}|at\s+\d|\d{1,2}(?::\d{2})?\s*(?:am|pm))\b/i.test(query.text);
  const liveAvailability = /\b(?:availability|available)\b/i.test(query.text) &&
    /\b(?:cars?|vehicles?|stock|inventory|appointments?|slots?|bookings?)\b/i.test(query.text);
  const chineseLiveAppointment = /(?:(?:今天|明天|后天|现在|周[一二三四五六日天]|\d{1,2}[点时]).{0,12}预约|预约.{0,12}(?:今天|明天|后天|现在|周[一二三四五六日天]|\d{1,2}[点时]|名额|空位|可用时间))/.test(query.text);
  if (/^(price|inventory|stock|availability|appointment|schedule|价格|库存|现车|预约时间)$/i.test(matchKey(query.topic ?? '')) ||
      /(?:现车|库存|有货|售价|成交价|落地价|多少[钱元]|价格|可预约时间|实时价格|还有车)/.test(query.text) ||
      /\b(?:price|cost|in[ -]?stock|inventory)\b/i.test(query.text) || liveAvailability ||
      (appointmentIntent && appointmentTime) || chineseLiveAppointment) {
    out.missing = ['structured_facts'];
    return out;
  }
  const docs = listKnowledgeDocuments(ctx, dealerId).filter(d => d.status === 'published' && isValidAt(d.valid_from,d.valid_until,ctx.clock.now(),dealerTz(dealer)) && (!official.test(d.topic) || d.scope === 'brand') && (!operational.test(d.topic) || d.scope === 'store'));
  const score = (d: KnowledgeDocument) => terms.reduce((n, t) => n + (d.title.toLowerCase().includes(t)?4:0) + (d.topic.toLowerCase().includes(t)?6:0) + (d.content.toLowerCase().includes(t)?1:0),0);
  // Rank to identify relevant topics, then include every applicable source in those topics.
  // A conflicting source need not use any of the question's words.
  const applicable = docs.filter(d => (['brand','model','model_year','trim','region','topic'] as const).every(k => query[k] == null || d[k] == null || matchKey(String(query[k])) === matchKey(String(d[k]))));
  const relevantTopics = new Set(applicable.filter(d => query.topic ? matchKey(d.topic) === matchKey(query.topic) : score(d) > 0).map(d => matchKey(d.topic)));
  const candidates = applicable.filter(d => relevantTopics.has(matchKey(d.topic))).sort((a, b) => score(b)-score(a) || a.id.localeCompare(b.id));
  out.documents = candidates;
  if (!candidates.length) {
    out.missing = ['knowledge'];
    return out;
  }
  for (const k of ['brand','model','model_year','trim','region'] as const) if (query[k] == null && candidates.some(d => d[k] != null && (k !== 'brand' || new Set(candidates.map(x=>x.brand)).size>1))) out.missing.push(k);
  if (out.missing.length) {
    out.status = 'clarify';
    return out;
  }
  for (const topic of new Set(candidates.map(d=>matchKey(d.topic)))) {
    const same = candidates.filter(d=>matchKey(d.topic)===topic);
    if (new Set(same.map(d=>d.content.trim())).size>1) out.conflicts.push(topic);
  }
  if (out.conflicts.length) {
    out.status = 'conflict';
    return out;
  }
  out.status = 'answered';
  out.facts = candidates.map(d => ({ kind: 'knowledge', id: d.id, claim: relevantPassage(d.content, terms) }));
  out.text = out.facts.map(f => f.claim).join('\n');
  return out;
}

/** Return one exact source paragraph/sentence; never paraphrase or join disjoint source text. */
function relevantPassage(content: string, terms: string[]): string {
  const paragraphs = content.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
  const passages = paragraphs.flatMap(p => p.length <= 240 ? [p] : (p.match(/[^。！？.!?\n]+[。！？.!?]?/g) ?? [p]).map(sentence => sentence.trim()).filter(Boolean));
  const score = (passage: string) => terms.reduce((sum, term) => sum + (passage.toLowerCase().includes(term) ? 1 : 0), 0);
  return passages.map((passage, index) => ({ passage, index, score: score(passage) })).sort((a, b) => b.score - a.score || a.index - b.index)[0]?.passage ?? content;
}
