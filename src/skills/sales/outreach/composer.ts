/**
 * Deterministic, persona-aware outreach composer (spec §12).
 *
 * A message reads like a salesperson typing on their phone: who I am in a few words, what you asked about (named,
 * never parroted back: the customer knows what they wrote), the store's answer, and one question that moves things on.
 * It is built from (a) what the customer's REAL public signal asks about (lead intent; the signal is kept as evidence)
 * and (b) Dealer Brain facts retrieved through answerFact, embedded verbatim so each factual phrase is backed by a
 * FactRef. Nothing about price, stock or offers is ever written from templates. The five account types keep clearly
 * different voices; no phone, WeChat or links (Xiaohongshu rule since 2025-01-07).
 */
import type { AppContext } from '../../../app/context.ts';
import type {
  AccountPersona,
  Dealer,
  Evidence,
  FactRef,
  Lead,
  LeadSignal,
  Offer,
  OfferType,
  OutreachKind,
  Vehicle,
  XhsAccount,
} from '../../../core/types.ts';
import { checkPlatformRules, detectContactInfoLeak } from '../../operations/compliance/index.ts';
import {
  answerFact,
  extractClaims,
  getProhibitedClaims,
  vehicleDisplayName,
  type FactAnswer,
} from '../../operations/dealer-brain/index.ts';
import { matchVehicle } from '../../operations/vehicle-brain/index.ts';
import { getBrandInfo } from '../../../domain/automotive-lexicon.ts';

export const MAX_OUTREACH_CHARS = 300;
export const MAX_QUOTE_CHARS = 18;

const COLOUR = '白黑灰蓝红棕银绿金紫橙黄米咖青粉';
const COLOUR_PAIR_RE = new RegExp(`([${COLOUR}])色?外(?:观|饰)?[、,，\\s]*([${COLOUR}])色?内`, 'u');
const COLOUR_SINGLE_RE = new RegExp(`([${COLOUR}])色|^([${COLOUR}])$`, 'u');
const CLAUSE_SPLIT_RE = /[，。！？!?,；;\n]+/u;
const QUOTE_PRIORITY_RE = /落地|优惠|现车|价|多少|贷款|分期|首付|置换|试驾|看车|提车|库存|车源|哪家|推荐|值得|怎么样|还是|对比|预算/u;
const OFFER_WORD: Partial<Record<OfferType, string>> = { trade_in: '置换', finance: '贷款', lease: '以租代购' };
const TRANSACTIONAL_STAGES = new Set(['price_shopping', 'active_shopping', 'dealer_selection', 'purchase_imminent']);

export interface ComposeInput {
  lead: Lead;
  account: XhsAccount;
  persona: AccountPersona | null;
  /** the dealer whose facts are quoted (the sending account's store) */
  dealer: Dealer;
  signal: LeadSignal | null;
  kind: OutreachKind;
  /** for follow-ups: the last touch that went out */
  previous_touch?: { sent_at: string | null } | null;
}

export interface ComposedOutreach {
  message: string;
  fact_refs: FactRef[];
  personalization: Evidence[];
  /** verbatim quote of the user's signal used in the message, if any */
  quote: string | null;
  facts_used: { kind: string; text: string }[];
}

interface FactPhrase {
  kind: 'inventory' | 'offer' | 'highlight';
  text: string;
  refs: FactRef[];
  /** lower = dropped first when the message is too long */
  priority: number;
}

export function parseColourIntent(text: string | undefined | null): { exterior?: string; interior?: string } {
  if (!text) return {};
  const pair = COLOUR_PAIR_RE.exec(text);
  if (pair) return { exterior: pair[1], interior: pair[2] };
  const single = COLOUR_SINGLE_RE.exec(text);
  const c = single?.[1] ?? single?.[2];
  return c ? { exterior: c } : {};
}

const chars = (s: string) => Array.from(s);
const clip = (s: string, max: number) => chars(s).slice(0, max).join('');

/**
 * A short verbatim quote of the user's own words that is safe to repeat back: no contact details, no prohibited
 * or ad-law phrases, and no fragment that would read as a factual claim (price / stock / rate) in OUR message.
 */
export function pickSignalQuote(
  content: string | null | undefined,
  prohibited: { phrase: string; reason: string }[],
  max = MAX_QUOTE_CHARS,
): string | null {
  if (!content) return null;
  const clauses = content
    .split(CLAUSE_SPLIT_RE)
    .map((c) => c.trim())
    .filter((c) => chars(c).length >= 2);
  const ordered = [...clauses.filter((c) => QUOTE_PRIORITY_RE.test(c)), ...clauses.filter((c) => !QUOTE_PRIORITY_RE.test(c))];
  for (const clause of ordered) {
    const candidate = chars(clause).length > max ? clip(clause, max) : clause;
    if (!content.includes(candidate)) continue;
    if (detectContactInfoLeak(candidate).length > 0) continue;
    if (!checkPlatformRules(candidate, { prohibited, max_length: MAX_OUTREACH_CHARS, channel: 'dm' }).passed) continue;
    if (extractClaims(`问“${candidate}”，`).length > 0) continue;
    return candidate;
  }
  return null;
}

function refsFor(answer: FactAnswer, claim: string): FactRef[] {
  return answer.facts.filter((f) => f.claim === claim);
}

function inventoryPhrase(ctx: AppContext, dealer: Dealer, lead: Lead, vehicle: Vehicle, label: string): FactPhrase | null {
  const intent = lead.intent ?? {};
  const wants =
    intent.inventory_intent === true ||
    Boolean(intent.color_intent) ||
    (Boolean(intent.trim) && TRANSACTIONAL_STAGES.has(intent.purchase_stage ?? ''));
  if (!wants) return null;
  const trim = intent.trim ? vehicle.trim : undefined;
  const colours = parseColourIntent(intent.color_intent);
  const pick = (answer: FactAnswer): string | null => {
    const claims = [...new Set(answer.facts.map((f) => f.claim))];
    return claims.find((c) => c.includes('现车')) ?? claims[0] ?? null;
  };
  if (colours.exterior) {
    const exact = answerFact(ctx, dealer.id, { kind: 'inventory', model: vehicle.model, trim, exterior_color: colours.exterior, interior_color: colours.interior });
    const claim = exact.found ? pick(exact) : null;
    if (claim) return { kind: 'inventory', text: `店里正好有，${claim}。`, refs: refsFor(exact, claim), priority: 5 };
  }
  const any = answerFact(ctx, dealer.id, { kind: 'inventory', model: vehicle.model, trim });
  const claim = any.found ? pick(any) : null;
  if (claim) {
    const lead_in = colours.exterior ? '这个配色我再帮你确认下，' : '';
    return { kind: 'inventory', text: `${lead_in}店里${label}现在有${claim}。`, refs: refsFor(any, claim), priority: 5 };
  }
  return { kind: 'inventory', text: `车源我这边再帮你一台台确认。`, refs: [], priority: 4 };
}

function offerPhrase(ctx: AppContext, dealer: Dealer, lead: Lead, vehicle: Vehicle): FactPhrase | null {
  const intent = lead.intent ?? {};
  const wants =
    intent.price_intent === true ||
    intent.discount_intent === true ||
    intent.financing_intent === true ||
    intent.leasing_intent === true ||
    intent.trade_in_intent === true ||
    TRANSACTIONAL_STAGES.has(intent.purchase_stage ?? '');
  if (!wants) return null;
  const trim = intent.trim ? vehicle.trim : undefined;
  let kind: 'finance' | 'lease' | 'trade_in' | 'offer' = 'offer';
  let preferred: OfferType[] = ['cash_discount'];
  if (intent.financing_intent) [kind, preferred] = ['finance', ['finance']];
  else if (intent.leasing_intent) [kind, preferred] = ['lease', ['lease']];
  else if (intent.trade_in_intent) [kind, preferred] = ['trade_in', ['trade_in']];
  let answer = answerFact(ctx, dealer.id, { kind, model: vehicle.model, trim });
  let programNote = '';
  if (!answer.found && kind !== 'offer') {
    const label = kind === 'finance' ? '贷款方案' : kind === 'lease' ? '以租代购方案' : '置换补贴';
    programNote = `${label}要按你的情况单独算，`;
    answer = answerFact(ctx, dealer.id, { kind: 'offer', model: vehicle.model, trim });
  }
  if (!answer.found) return programNote ? { kind: 'offer', text: `${programNote.replace(/，$/u, '')}。`, refs: [], priority: 3 } : null;

  const offerIds = [...new Set(answer.facts.filter((f) => f.kind === 'offer').map((f) => f.id))];
  const offers = offerIds.map((id) => ctx.db.table('offers').get(id)).filter((o): o is Offer => Boolean(o));
  if (offers.length === 0) return null;
  offers.sort(
    (a, b) =>
      Number(preferred.includes(b.type)) - Number(preferred.includes(a.type)) ||
      Number(b.type === 'cash_discount') - Number(a.type === 'cash_discount') ||
      (b.amount ?? 0) - (a.amount ?? 0) ||
      a.id.localeCompare(b.id),
  );
  const offer = offers[0];
  const refs = answer.facts.filter((f) => f.kind === 'offer' && f.id === offer.id);
  if (refs.length === 0) return null;
  const claims = refs.map((r) => r.claim);
  return {
    kind: 'offer',
    // Said by what it is (置换 / 贷款 / 优惠), not by its campaign title: 「置换补贴，补贴8000元」 repeats itself.
    text: `${programNote}店里${OFFER_WORD[offer.type] ?? ''}现在有${claims.join('，')}。`,
    refs,
    priority: 3,
  };
}

function highlightPhrase(ctx: AppContext, dealer: Dealer, lead: Lead, vehicle: Vehicle, label: string): FactPhrase | null {
  const answer = answerFact(ctx, dealer.id, { kind: 'highlights', model: vehicle.model, trim: lead.intent?.trim ? vehicle.trim : undefined });
  if (!answer.found) return null;
  const ref = answer.facts.find((f) => f.id === vehicle.id) ?? answer.facts[0];
  if (!ref) return null;
  return { kind: 'highlight', text: `${label}有个点你可以留意：${ref.claim}。`, refs: [ref], priority: 2 };
}

/**
 * What the customer asked about, said back in a few words, and the one question a salesperson would ask next.
 * Most specific first: a stated program (置换 / 贷款) beats price, price beats stock, stock beats 看车.
 */
function askedAbout(intent: Lead['intent'], label: string | null, you: string): { what: string; ack: string; ask: string } {
  const car = label ?? '这款车';
  const rival = intent.competing_models?.[0];
  if (intent.trade_in_intent) return { what: '置换', ack: `看到${you}在问置换`, ask: `${you}现在开的什么车、大概几年了？我先帮${you}估个价。` };
  if (intent.financing_intent || intent.leasing_intent)
    return { what: '贷款', ack: `看到${you}在问贷款`, ask: `首付大概想放多少？我按这个帮${you}算下月供。` };
  if (rival && label) return { what: `${label}和${rival}怎么选`, ack: `看到${you}在${label}和${rival}之间纠结`, ask: `${you}最在意的是空间、续航还是价格？我按这个帮${you}对比下。` };
  if (intent.price_intent || intent.discount_intent)
    return { what: '价格', ack: `看到${you}在问${label ? `${label}的` : ''}价格`, ask: `${you}是打算全款还是贷款？我按${you}的情况算个落地价。` };
  if (intent.inventory_intent || intent.color_intent)
    return { what: '现车', ack: `看到${you}在找${intent.color_intent ? `${intent.color_intent}的` : ''}${car}`, ask: `${you}大概什么时候想提车？我按时间帮${you}盯着。` };
  if (intent.visit_intent) return { what: '看车', ack: `看到${you}想去看看实车`, ask: `${you}哪天方便？我提前把车备好。` };
  if (intent.dealer_selection_intent) return { what: '选店', ack: `看到${you}在问去哪家店买`, ask: `${you}主要在意价格还是服务？我跟${you}说实话。` };
  return { what: label ? `关注${label}` : '在看车', ack: label ? `看到${you}在看${label}` : `看到${you}最近在看车`, ask: `${you}现在主要在纠结哪一点？我帮${you}参谋下。` };
}

/** The store as people say it: city + brand (「杭州宝马」), never the registered name of the dealership. */
function storeShortName(dealer: Dealer): string {
  const brand = dealer.brands[0] ? (getBrandInfo(dealer.brands[0])?.brand_zh ?? dealer.brands[0]) : '';
  return brand && dealer.city ? `${dealer.city}${brand}` : dealer.name;
}

function nameOf(account: XhsAccount, persona: AccountPersona | null): string {
  return account.salesperson_name?.trim() || persona?.persona_name?.trim() || account.nickname;
}

interface Part {
  text: string;
  /** optional parts are dropped (lowest priority first) when the message exceeds MAX_OUTREACH_CHARS */
  priority: number | null;
  refs?: FactRef[];
}

function assemble(parts: Part[]): { message: string; refs: FactRef[] } {
  let active = parts.filter((p) => p.text);
  const length = () => chars(active.map((p) => p.text).join('')).length;
  while (length() > MAX_OUTREACH_CHARS) {
    const droppable = active.filter((p) => p.priority !== null).sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
    if (droppable.length === 0) break;
    active = active.filter((p) => p !== droppable[0]);
  }
  const message = active.map((p) => p.text).join('');
  const refs: FactRef[] = [];
  const seen = new Set<string>();
  for (const p of active) {
    for (const r of p.refs ?? []) {
      const key = `${r.kind}:${r.id}:${r.claim}`;
      if (seen.has(key) || !message.includes(r.claim)) continue;
      seen.add(key);
      refs.push(r);
    }
  }
  return { message: chars(message).length > MAX_OUTREACH_CHARS ? clip(message, MAX_OUTREACH_CHARS) : message, refs };
}

/** Compose the outreach text for one lead from the sending account's point of view. */
export function composeOutreachMessage(ctx: AppContext, input: ComposeInput): ComposedOutreach {
  const { lead, account, persona, dealer, signal, kind } = input;
  const intent = lead.intent ?? {};
  const prohibited = getProhibitedClaims(ctx, dealer.id).map((p) => ({ phrase: p.phrase, reason: p.reason }));
  const personalization: Evidence[] = [];

  // 车型库 (RAG): the trim the lead asked about, as it stands in the store's live line-up today.
  const vehicle = intent.model
    ? (matchVehicle(ctx, dealer.id, { brand: intent.brand, model: intent.model, trim: intent.trim })?.vehicle ?? null)
    : null;
  const label = vehicle ? (intent.trim ? vehicleDisplayName(vehicle) : `${vehicle.brand_zh}${vehicle.model_zh}`) : null;
  const brandZh = vehicle?.brand_zh ?? '';
  if (label) personalization.push({ code: 'requested_vehicle', label: `关注车型 ${label}`, source_ref: lead.id });

  // ── the user's real public signal: kept as evidence, answered in the message, never quoted back ─────────
  let quote: string | null = null;
  if (signal) {
    quote = pickSignalQuote(signal.content, prohibited);
    const title = signal.post_title?.trim() ? clip(signal.post_title.trim().replace(/[《》]/gu, ''), 16) : null;
    if (quote) personalization.push({ code: 'public_signal', label: '回应客户公开信号', quote, source_ref: signal.id });
    else if (title) personalization.push({ code: 'public_signal_post', label: '回应客户留言所在笔记', quote: title, source_ref: signal.id });
  }
  const formal = account.account_type === 'official';
  const you = formal ? '您' : '你';
  const topic = askedAbout(intent, label, you);
  personalization.push({ code: 'answered_topic', label: `回应：${topic.what}`, source_ref: lead.id });

  // ── Dealer Brain facts (verbatim claims) ─────────────────────────────────
  const facts: FactPhrase[] = [];
  if (vehicle && label) {
    const inv = inventoryPhrase(ctx, dealer, lead, vehicle, label);
    if (inv) facts.push(inv);
    const offer = offerPhrase(ctx, dealer, lead, vehicle);
    if (offer) facts.push(offer);
    if (facts.length === 0 || (account.account_type === 'model_specialist' && !facts.some((f) => f.kind === 'inventory'))) {
      const hl = highlightPhrase(ctx, dealer, lead, vehicle, label);
      if (hl) facts.push(hl);
    }
  }
  for (const f of facts) {
    if (f.refs.length > 0) personalization.push({ code: `${f.kind}_fact`, label: `引用门店数据：${f.refs.map((r) => r.claim).join('、')}`, source_ref: f.refs[0].id });
  }

  const name = nameOf(account, persona);
  // A creator account is not the store: it names the store instead of saying 「店里」.
  const speaksForStore = account.account_type === 'official' || account.account_type === 'salesperson';
  const factParts: Part[] = facts.map((f) => ({
    text: f.text.replace(/你/gu, you).replace(/店里/gu, speaksForStore ? '店里' : storeShortName(dealer)),
    priority: f.priority,
    refs: f.refs,
  }));
  const focus = (persona?.focus_models ?? []).slice(0, 2).join('、') || label || '新车';
  const city = account.city || dealer.city;
  const store = storeShortName(dealer);

  const parts: Part[] = [];
  if (kind === 'follow_up') {
    const days = input.previous_touch?.sent_at
      ? Math.max(1, Math.round((ctx.clock.now().getTime() - Date.parse(input.previous_touch.sent_at)) / 86_400_000))
      : null;
    const when = days ? `${days}天前` : '之前';
    const intro = formal ? '您好，' : account.account_type === 'salesperson' ? `你好，我是${name}，` : `你好，我是「${account.nickname}」，`;
    parts.push({ text: `${intro}${when}跟${you}聊过${label ?? '选车'}的事，最近还在看吗？`, priority: null });
    const offer = factParts.find((f) => f.refs?.some((r) => r.kind === 'offer'));
    if (offer) parts.push(offer);
    parts.push({ text: `有问题随时问我；暂时不考虑也回我一句，我就不再打扰啦。`, priority: null });
    const built = assemble(parts);
    return {
      message: built.message,
      fact_refs: built.refs,
      personalization: [...personalization, { code: 'previous_touch', label: `跟进${when}的首次私信`, source_ref: lead.id }],
      quote: null,
      facts_used: facts.filter((f) => f.kind === 'offer').map((f) => ({ kind: f.kind, text: f.text })),
    };
  }

  const intro: Record<XhsAccount['account_type'], string> = {
    official: `您好，这里是${store}官方号。`,
    salesperson: `你好，我是${name}，在${store}做销售。`,
    model_specialist: `你好，我是「${account.nickname}」，平时专门实测${focus}。`,
    local_guide: `哈喽，我是「${account.nickname}」，平时整理${city}买车攻略。`,
    customer_story: `你好，我是「${account.nickname}」，平时记录${brandZh || '新能源'}车主的用车故事。`,
  };
  parts.push({ text: intro[account.account_type] ?? intro.salesperson, priority: null });
  parts.push({ text: `${topic.ack}${factParts.length ? '，' : '。'}`, priority: null });
  parts.push(...factParts);
  parts.push({ text: topic.ask, priority: null });
  const built = assemble(parts);
  const kept = facts.filter((f) => f.refs.length === 0 || f.refs.some((r) => built.message.includes(r.claim)));
  return {
    message: built.message,
    fact_refs: built.refs,
    personalization,
    quote: null,
    facts_used: kept.map((f) => ({ kind: f.kind, text: f.text })),
  };
}
