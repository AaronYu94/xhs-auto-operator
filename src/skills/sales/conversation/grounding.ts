import type { AppContext } from '../../../app/context.ts';
import type { ConversationMemory, ConversationMessage, ConversationQuestion, ConversationReplyGrounding, ConversationRetrievalEvidence, ConversationSlots, FactRef } from '../../../core/types.ts';
import { normalizeText } from '../../../core/text.ts';
import { PolicyError } from '../../../core/errors.ts';
import { answerFact, getDealer, retrieveKnowledge, type FactQuestionKind } from '../../operations/dealer-brain/index.ts';
import { matchVehicle, vehicleFaqAnswer } from '../../operations/vehicle-brain/index.ts';
import { getConversationMemory } from './memory.ts';
import { knowledgeContext } from './questions.ts';

const STRUCTURED = new Set(['price', 'inventory', 'finance', 'lease', 'trade_in', 'highlights']);
export interface QuestionSegment { kind: string; text: string; facts: FactRef[]; question_id: string }

/** Check every catalog-backed claim, including fallback alternatives, against the same customer scope. */
function structuredFactsApply(ctx: AppContext, dealerId: string, current: ConversationSlots, facts: FactRef[]): boolean {
  const brands = getDealer(ctx, dealerId).brands.map(normalizeText);
  return facts.every(fact => {
    const vehicle = fact.kind === 'vehicle' ? ctx.db.table('vehicles').get(fact.id)
      : fact.kind === 'inventory' ? ctx.db.table('vehicles').get(ctx.db.table('inventory').get(fact.id)?.vehicle_id ?? '') : undefined;
    if (!vehicle) return fact.kind !== 'vehicle' && fact.kind !== 'inventory';
    return brands.includes(normalizeText(vehicle.brand)) &&
      (!current.brand || normalizeText(vehicle.brand) === normalizeText(current.brand)) &&
      (!current.model || normalizeText(vehicle.model) === normalizeText(current.model)) &&
      (!current.trim || normalizeText(vehicle.trim) === normalizeText(current.trim)) &&
      (current.model_year == null || vehicle.model_year === current.model_year);
  });
}

export function answerQuestions(ctx: AppContext, dealerId: string, memory: ConversationMemory, colour: { exterior?: string; interior?: string }) {
  const segments: QuestionSegment[] = [];
  const retrievals: ConversationRetrievalEvidence[] = [];
  const questions = memory.questions.filter(q => q.message_id === memory.latest_message_id);
  const push = (q: ConversationQuestion, text: string, facts: FactRef[]) => { segments.push({ kind: q.kind, text, facts, question_id: q.id }); q.response = text; q.facts = facts; q.updated_at = ctx.clock.iso(); };
  for (const q of questions) {
    if (STRUCTURED.has(q.kind)) {
      const answer = answerFact(ctx, dealerId, { kind: q.kind as FactQuestionKind, ...knowledgeContext(memory.current),
        ...(q.kind === 'inventory' && colour.exterior ? { exterior_color: colour.exterior } : {}),
        ...(q.kind === 'inventory' && colour.interior ? { interior_color: colour.interior } : {}),
      });
      const wrongScope = !structuredFactsApply(ctx, dealerId, memory.current, answer.facts);
      q.status = wrongScope ? 'clarify' : answer.found ? 'ready' : 'missing';
      push(q, wrongScope ? '您指定车型、年款或配置的门店数据需要顾问单独核实，确认后再答复。' : answer.text, wrongScope ? [] : answer.facts);
      if (q.kind === 'inventory' && !wrongScope && !answer.found && (colour.exterior || colour.interior)) {
        const alternatives = answerFact(ctx, dealerId, { kind: 'inventory', ...knowledgeContext(memory.current) });
        if (alternatives.found && structuredFactsApply(ctx, dealerId, memory.current, alternatives.facts)) segments.push({ kind: q.kind, text: alternatives.text, facts: alternatives.facts, question_id: q.id });
      }
      continue;
    }
    const topic = q.kind === 'unknown' ? undefined : q.kind;
    const result = retrieveKnowledge(ctx, dealerId, { text: q.text, ...knowledgeContext(memory.current), ...(topic ? { topic } : {}) });
    const snapshot: ConversationRetrievalEvidence = { question_id: q.id, text: q.text, ...(topic ? { topic } : {}), status: result.status, facts: result.facts,
      documents: result.documents.map(d => ({ id: d.id, document_id: d.document_id, version: d.version, title: d.title, source: d.source, source_locator: d.source_locator })), missing: result.missing, conflicts: result.conflicts };
    retrievals.push(snapshot);
    if (result.status === 'answered') { q.status = 'ready'; push(q, result.text, result.facts); continue; }
    // A managed conflict or missing discriminator must never be bypassed with a legacy card.
    if (result.status === 'missing' && !result.documents.length && !result.missing.includes('structured_facts')) {
      const card = memory.current.model ? matchVehicle(ctx, dealerId, { ...knowledgeContext(memory.current), text: q.text }) : null;
      const applicable = card && getDealer(ctx, dealerId).brands.some(b => normalizeText(b) === normalizeText(card.vehicle.brand)) &&
        normalizeText(card.vehicle.model) === normalizeText(memory.current.model!) &&
        (!memory.current.brand || normalizeText(card.vehicle.brand) === normalizeText(memory.current.brand)) &&
        (!memory.current.trim || normalizeText(card.vehicle.trim) === normalizeText(memory.current.trim)) &&
        (memory.current.model_year == null || card.vehicle.model_year === memory.current.model_year);
      const faq = card && applicable ? vehicleFaqAnswer(card, q.text) : null;
      if (card && faq) { q.status = 'ready'; push(q, faq.faq.answer, card.fact_refs.filter(r => r.kind === 'vehicle')); continue; }
    }
    q.status = result.status;
    const labels: Record<string, string> = { model: '车型', model_year: '年款', trim: '配置版本', region: '使用地区', brand: '品牌' };
    const reply = result.status === 'clarify' ? `关于${topicLabel(q.kind)}，请确认${result.missing.map(k => labels[k] ?? k).join('、')}，我再按适用资料核实。`
      : result.status === 'conflict' ? `关于${topicLabel(q.kind)}，现有资料有冲突，需要顾问核实后答复。`
      : `关于${topicLabel(q.kind)}，目前缺少可确认的资料，需要顾问核实后答复。`;
    push(q, reply, []);
  }
  const unresolved = questions.filter(q => q.status !== 'ready');
  const context = [memory.current.model, memory.current.trim, memory.current.model_year ? `${memory.current.model_year}款` : null,
    memory.current.location, memory.current.budget_max ? `预算上限${memory.current.budget_max}元` : null,
    memory.current.home_charging === false ? '无家充条件' : memory.current.home_charging === true ? '有家充条件' : null, memory.current.usage].filter(Boolean).join('、');
  const handoff = unresolved.length ? `请核实客户问题：${unresolved.map(q => `“${q.text}”（${q.status === 'conflict' ? '资料冲突' : q.status === 'clarify' ? '需补充车型/年款/配置/地区' : '缺少有效资料'}）`).join('；')}。客户当前情况：${context || '车型及约束待确认'}。核实适用资料后人工答复。` : null;
  return { segments, retrievals, handoff };
}

function topicLabel(kind: string): string {
  return ({ warranty: '质保', charging: '充电', configuration: '车型配置', service: '售后服务', appointment_process: '预约流程', unknown: '您提到的问题' } as Record<string, string>)[kind] ?? '您提到的问题';
}

/** No mutation of drafts/attempt history: stale drafts remain available for delivery reconciliation. */
export function requireFreshReply(ctx: AppContext, message: ConversationMessage, dealerId: string): void {
  const memory = getConversationMemory(ctx, message.conversation_id);
  const grounding = message.grounding;
  if (grounding) {
    if (grounding.memory_version !== memory.version || grounding.source_message_id !== memory.latest_message_id || JSON.stringify(grounding.context) !== JSON.stringify(memory.current))
      throw new PolicyError('reply_stale', '客户有新消息或上下文已更新，请重新生成并审核回复');
    for (const old of grounding.retrievals) {
      const current = retrieveKnowledge(ctx, dealerId, { text: old.text, ...knowledgeContext(memory.current), ...(old.topic ? { topic: old.topic } : {}) });
      const evidence = (facts: FactRef[]) => facts.map(f => `${f.id}:${f.claim}`).sort();
      if (current.status !== old.status || JSON.stringify(current.documents.map(d => d.id).sort()) !== JSON.stringify(old.documents.map(d => d.id).sort()) || JSON.stringify(evidence(current.facts)) !== JSON.stringify(evidence(old.facts)))
        throw new PolicyError('reply_knowledge_stale', '适用知识已更新或过期，请重新生成并审核回复');
    }
  } else {
    // Legacy drafts have no source-message binding. Reject after any later ingested inbound (row order
    // handles equal timestamps), while preserving manual reconciliation of preexisting unknown attempts.
    const newer = ctx.db.get<{ id: string }>(`SELECT id FROM conversation_messages WHERE conversation_id=? AND direction='inbound'
      AND rowid > (SELECT rowid FROM conversation_messages WHERE id=?) LIMIT 1`, message.conversation_id, message.id);
    if (newer) throw new PolicyError('reply_stale', '客户有新消息，请重新生成并审核回复');
    if (message.fact_refs.some(f => f.kind === 'knowledge' && Object.hasOwn(ctx.db.table('dealer_knowledge').get(f.id)?.data ?? {}, 'library')))
      throw new PolicyError('reply_knowledge_stale', '旧草稿缺少适用知识证据，请重新生成并审核回复');
  }
}

export function replyGrounding(memory: ConversationMemory, retrievals: ConversationRetrievalEvidence[], questionIds: string[]): ConversationReplyGrounding {
  return { memory_version: memory.version, source_message_id: memory.latest_message_id!, context: memory.current, question_ids: questionIds, retrievals };
}
