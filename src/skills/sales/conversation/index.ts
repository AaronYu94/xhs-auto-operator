import { AUTOMATIC_ACTOR, dispatchAutomaticMessages, initializeAutomaticMessaging, requireAutomaticMessage } from '../automatic-messages.ts';
import { rememberInbound, saveMemory, handoffMemory, markQuestionsAnswered, summarizeHandoff, getConversationMemory } from './memory.ts';
import { answerQuestions, replyGrounding, requireFreshReply } from './grounding.ts';
export { getConversationMemory, resolveConversationHandoff, reopenConversationHandoff } from './memory.ts';
export type { ConversationMemory, ConversationQuestion, ConversationReplyGrounding, ConversationRetrievalEvidence } from './memory.ts';
import { requireAccountSendIdle } from '../send-lock.ts';
import { updateLeadContact } from '../../operations/crm/contact.ts';
import { hasSalesAuthorization, requireAccountDuty } from '../../../operator/account-duties.ts';
/**
 * Conversation agent (spec §13, ARCHITECTURE §6 / §8 C3 / §10.4).
 *
 * processInboundMessage  a user's DM reply (from the provider inbox, or typed in by a salesperson who received it in
 *                        the Xiaohongshu app) → conversation + message, lead signal, funnel stage, global do-not-contact,
 *                        voluntarily provided contact, appointment, sales qualification and a FACT-GROUNDED reply draft.
 * approveReply / sendReply / markReplySentManually  the human review and explicit delivery path. A reply is `sent` ONLY with a provider-confirmed id;
 *                        when the provider cannot send DMs (Xiaohongshu has no authorized DM API) a human sends it in the
 *                        app and records `sent_manually` with `sent_by`.
 * pollInbox              honest inbox polling: UNAVAILABLE / REQUIRES_AUTH are reported, never simulated.
 * ingestJuguangLeads     聚光「私信API对接」lead records (voluntarily provided contact) → CRM leads.
 *
 * Reply drafts contain dealer facts ONLY from Dealer Brain (`answerFact`) with FactRefs, are re-verified with
 * `verifyClaims` and platform rules (no phone / WeChat / links in DMs), and are discarded — with a human hand-off —
 * when verification fails. Manual mode caps AI turns by `max_ai_conversation_turns`.
 */
import type { AppContext } from '../../../app/context.ts';
import { AppError, NotFoundError, PolicyError, ValidationError } from '../../../core/errors.ts';
import { newId } from '../../../core/ids.ts';
import { normalizeText, truncate } from '../../../core/text.ts';
import type {
  AccountPersona,
  Appointment,
  AccountType,
  CapabilityStatus,
  Conversation,
  ConversationIntent,
  ConversationMessage,
  ConversationMemory,
  ConversationReplyGrounding,
  ConversationSlots,
  Dealer,
  Evidence,
  FactRef,
  IntentDetection,
  Lead,
  LeadStage,
  ScoreTier,
  XhsAccount,
} from '../../../core/types.ts';
import { v, type Infer } from '../../../core/validate.ts';
import { CITY_PROVINCE } from '../../../domain/automotive-lexicon.ts';
import type { XhsInboxResult } from '../../../providers/xhs/types.ts';
import type { JuguangLead } from '../../../providers/xhs/juguang-webhook.ts';
import { assignInboundReceiver, getActiveAssignment } from '../../acquisition/account-assignment/index.ts';
import { detectIntentRules } from '../../acquisition/intent-detection/nlu.ts';
import { findLeadByIdentity, upsertLeadFromSignal } from '../../acquisition/lead-deduplication/index.ts';
import { parseColorIntent } from '../../acquisition/lead-scoring/index.ts';
import { effectiveOutreachPolicy, ensurePersona, requireAccount } from '../../operations/account-brain/index.ts';
import { isAccountOperable } from '../../operations/account-health/index.ts';
import { DEFAULT_MAX_LENGTH, checkPlatformRules } from '../../operations/compliance/index.ts';
import { isSuppressed, isTerminalStage, refreshNextAction, suppressContact, transitionLead } from '../../operations/crm/index.ts';
import {
  answerFact,
  getDealer,
  getDealerProfile,
  getProhibitedClaims,
  verifyClaims,
  type FactQuestionKind,
} from '../../operations/dealer-brain/index.ts';
import { matchVehicle, vehicleFaqAnswer } from '../../operations/vehicle-brain/index.ts';
import { applyVoicePronoun, getAccountVoice } from '../../content/account-voice/index.ts';
import { defineSkill } from '../../registry.ts';
import { getActiveAppointment, upsertAppointment, vehicleInterestFor } from '../appointment/index.ts';
import { qualifyLead } from '../qualification/index.ts';
import { recordInboxCoverage, invalidateInboxPeers, holdInboxUntilCompleteRead, inboxPollHealth, inboxPollReason, recordInboxPollFailure, recordInboxPollSuccess } from './inbox-health.ts';
import { INBOX_REPLAY_OVERLAP_MS } from '../../../providers/xhs/dm-read.ts';
import { analyzeConversationMessage, contactPhoneCandidates, detectContactInfo, extractSlots } from './nlu.ts';

export const CONVERSATION_AGENT = 'conversation-agent';
const AGENT_ACTOR = `agent:${CONVERSATION_AGENT}`;
const SKILL = 'conversation';
const PLATFORM = 'xiaohongshu' as const;
export const DM_MAX_LENGTH = DEFAULT_MAX_LENGTH.dm;
/** Same content typed in twice within this window is treated as one inbound message (manual entry). */
export const MANUAL_DUPLICATE_WINDOW_MS = 120_000;
/** Replay recent timestamps to tolerate equal timestamps and modest provider delivery delay. */
export { INBOX_REPLAY_OVERLAP_MS };

export const HANDOFF_REASONS = {
  non_owner: '非负责账号收到回复',
  negotiation: '价格谈判/投诉，需要销售人工跟进',
  turn_limit: 'AI对话已达轮次上限，转人工',
  closed_lead: '线索已关闭，需人工判断是否继续沟通',
  suppressed_inbound: '勿扰用户主动来信，需人工判断是否回复',
  verification_failed: '自动回复草稿未通过事实/合规校验',
} as const;

/** Bargaining, complaints and disputes are never handled by the AI. */
const NEGOTIATION_RE =
  /砍价|再便宜|便宜点|能便宜|最低价|最低多少|底价|能不能少|少点|让点|包牌|送.{0,4}(?:膜|保养|装潢|脚垫)|投诉|差评|退定|退订金|退定金|退款|纠纷|律师|12315|骗子|欺骗|坑人|举报/;

export interface InboundMessageInput {
  account_id: string;
  platform_user_id: string;
  username?: string | null;
  content: string;
  received_at?: string;
  provider_sequence?: string;
  observed_at?: string;
  history_baseline?: boolean;
  history_after?: string;
  provider_message_id?: string | null;
  source: 'provider' | 'manual';
  /** additive: who entered a manual message (default operator:console for manual, agent:conversation-agent for provider) */
  actor?: string;
}

export interface InboundResult {
  conversation: Conversation;
  message: ConversationMessage;
  lead: Lead;
  intents: ConversationIntent[];
  slots: ConversationSlots;
  reply_draft: ConversationMessage | null;
  actions: string[];
  duplicate: boolean;
}

const inboundValidator = v.object({
  account_id: v.string({ min: 1, max: 200 }),
  platform_user_id: v.string({ min: 1, max: 200 }),
  username: v.optional(v.nullable(v.string({ max: 200 }))),
  content: v.string({ min: 1, max: 5000 }),
  received_at: v.optional(v.string({ min: 1 })),
  provider_sequence: v.optional(v.string({ min: 1, max: 19 })),
  observed_at: v.optional(v.string({ min: 1 })),
  history_baseline: v.optional(v.boolean()),
  history_after: v.optional(v.string({ min: 1 })),
  provider_message_id: v.optional(v.nullable(v.string({ min: 1, max: 300 }))),
  source: v.literal(['provider', 'manual'] as const),
  actor: v.optional(v.string({ min: 1, max: 200 })),
});

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function requireText(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new ValidationError(path, 'expected non-empty string');
  return value.trim();
}

function toIso(value: string | undefined, path: string): string | null {
  if (value === undefined) return null;
  const t = Date.parse(value);
  if (Number.isNaN(t)) throw new ValidationError(path, `invalid timestamp ${JSON.stringify(value)}`);
  return new Date(t).toISOString();
}

const later = (a: string, b: string): string => (Date.parse(b) > Date.parse(a) ? b : a);

function leadSuppressed(ctx: AppContext, lead: Lead): boolean {
  return lead.suppressed || isSuppressed(ctx, lead.platform_user_id, lead.platform) !== null;
}

function requireLead(ctx: AppContext, leadId: string): Lead {
  const lead = ctx.db.table('leads').get(leadId);
  if (!lead) throw new NotFoundError('lead', leadId);
  return lead;
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Error && /UNIQUE constraint failed/i.test(err.message);
}

function managedAccountFor(ctx: AppContext, groupId: string, platformUserId: string): XhsAccount | undefined {
  return (
    ctx.db.table('xhs_accounts').findOne({ group_id: groupId, platform_account_id: platformUserId }) ??
    ctx.db.table('xhs_accounts').findOne({ group_id: groupId, platform_user_id: platformUserId })
  );
}

/** Transition that tolerates the funnel's "already passed" no-ops and a concurrent do-not-contact refusal. */
function advance(ctx: AppContext, lead: Lead, to: LeadStage, reason: string, actor: string, actions: string[]): void {
  if (isTerminalStage(lead.stage) || leadSuppressed(ctx, lead)) return;
  try {
    const res = transitionLead(ctx, lead.id, to, { reason, actor });
    if (res.changed) actions.push(`stage:${to}`);
  } catch (err) {
    if (err instanceof PolicyError && (err.code === 'contact_suppressed' || err.code === 'invalid_transition')) return;
    throw err;
  }
}

// ── colours asked in a message ('白外红内', '外白内红', '白色的') ─────────────────────

const C_EXT = '[白黑灰蓝红棕银绿金紫橙黄青米咖]';
const C_INT = '[白黑灰蓝红棕米咖驼]';
const COLOR_COMBO_RE = new RegExp(`(${C_EXT})色?(?:外观|外饰|车身|外)[ +/、,和配]?(${C_INT})色?(?:内饰|内)`, 'u');
const COLOR_COMBO_REVERSED_RE = new RegExp(`(?:外观|外饰|车身|外)(${C_EXT})色?[ +/、,和配]?(?:内饰|内)(${C_INT})`, 'u');
const COLOR_SINGLE_RE = new RegExp(`(${C_EXT})色(?!调|系)`, 'u');

export function colourOfMessage(content: string, lead?: Pick<Lead, 'intent'>): { exterior?: string; interior?: string } {
  const text = content.normalize('NFKC');
  const combo = COLOR_COMBO_RE.exec(text) ?? COLOR_COMBO_REVERSED_RE.exec(text);
  if (combo) return { exterior: combo[1], interior: combo[2] };
  const single = COLOR_SINGLE_RE.exec(text);
  if (single) return { exterior: single[1] };
  const stored = lead?.intent?.color_intent;
  if (stored) {
    const spec = parseColorIntent(stored);
    if (spec.exterior || spec.interior) return spec;
  }
  return {};
}

// ── reply composition ────────────────────────────────────────────────────────

const FACT_KIND_BY_INTENT: readonly [ConversationIntent, FactQuestionKind][] = [
  ['inventory_query', 'inventory'],
  ['price_query', 'price'],
  ['finance_query', 'finance'],
  ['lease_query', 'lease'],
  ['trade_in', 'trade_in'],
  ['model_comparison', 'highlights'],
];

const FACT_KIND_LABELS: Record<string, string> = {
  inventory: '现车情况',
  price: '价格与优惠',
  finance: '贷款方案',
  lease: '租赁方案',
  trade_in: '置换政策',
  highlights: '车型亮点',
  store: '门店地址',
  vehicle_faq: '车型资料',
};

function greetingFor(account: XhsAccount, persona: AccountPersona): string {
  const type: AccountType = account.account_type;
  switch (type) {
    case 'salesperson':
      return `您好，我是${account.salesperson_name?.trim() || persona.persona_name?.trim() || account.nickname}～`;
    case 'local_guide':
      return `你好呀，这里是${account.nickname}～`;
    case 'model_specialist':
      return `您好，这里是${account.nickname}。`;
    default:
      return `您好，这里是${account.nickname}～`;
  }
}

export interface ReplyPlan {
  grounding?: ConversationReplyGrounding;
  handoff?: string | null;
  text: string;
  facts: FactRef[];
  /** fact kinds included in the reply */
  answered: string[];
  /** fact kinds left out because the DM length limit was reached */
  skipped: string[];
}

interface ComposeInput {
  memory?: ConversationMemory;
  dealer: Dealer;
  account: XhsAccount;
  persona: AccountPersona;
  lead: Lead;
  slots: ConversationSlots;
  intents: ConversationIntent[];
  content: string;
  appointment: Appointment | null;
  appointment_requested: boolean;
  contact_acquired: boolean;
  first_inbound: boolean;
}

/**
 * Build a reply from Dealer Brain answers only. Returns null when the message needs no reply (e.g. a plain "好的"
 * in an ongoing conversation).
 */
export function composeReply(ctx: AppContext, p: ComposeInput): ReplyPlan | null {
  const model = p.memory ? p.slots.model : (p.slots.model ?? p.lead.intent.model);
  const trim = p.memory ? p.slots.trim : (p.slots.model ? p.slots.trim : (p.slots.trim ?? p.lead.intent.trim));
  const colour = colourOfMessage(p.content, p.lead);
  const segments: { kind: string; text: string; facts: FactRef[] }[] = [];
  const seenText = new Set<string>();
  const push = (kind: string, text: string, facts: FactRef[]) => {
    const key = normalizeText(text);
    if (!text.trim() || seenText.has(key)) return;
    seenText.add(key);
    segments.push({ kind, text, facts });
  };

  const grounded = p.memory ? answerQuestions(ctx, p.dealer.id, p.memory, colour) : null;
  if (grounded) for (const segment of grounded.segments) push(segment.kind, segment.text, segment.facts);
  for (const [intent, kind] of p.memory ? [] : FACT_KIND_BY_INTENT) {
    if (!p.intents.includes(intent)) continue;
    const question = {
      kind,
      ...(model ? { model } : {}),
      ...(trim ? { trim } : {}),
      ...(kind === 'inventory' && colour.exterior ? { exterior_color: colour.exterior } : {}),
      ...(kind === 'inventory' && colour.interior ? { interior_color: colour.interior } : {}),
    };
    const answer = answerFact(ctx, p.dealer.id, question);
    push(kind, answer.text, answer.facts);
    if (kind === 'inventory' && !answer.found && (colour.exterior || colour.interior) && (model || trim)) {
      const alternatives = answerFact(ctx, p.dealer.id, { kind: 'inventory', ...(model ? { model } : {}), ...(trim ? { trim } : {}) });
      if (alternatives.found) push('inventory', alternatives.text, alternatives.facts);
    }
  }

  // 车型库 (RAG): a question the fact kinds do not cover — charging, warranty, space, servicing — may still have an
  // answer on the matched vehicle card. That text was verified against the store's own data when it was written.
  if (segments.length === 0 && !p.memory) {
    const card = matchVehicle(ctx, p.dealer.id, { model: model ?? undefined, trim: trim ?? undefined, text: p.content });
    const faq = card ? vehicleFaqAnswer(card, p.content) : null;
    if (card && faq) push('vehicle_faq', faq.faq.answer, card.fact_refs.filter((r) => r.kind === 'vehicle'));
  }

  if (p.appointment_requested || p.appointment) {
    const parts: string[] = [];
    const facts: FactRef[] = [];
    if (p.dealer.address.trim()) {
      parts.push(`门店地址：${p.dealer.address}`);
      facts.push({ kind: 'dealer', id: p.dealer.id, claim: p.dealer.address });
    }
    if (p.dealer.business_hours.trim()) {
      parts.push(`营业时间：${p.dealer.business_hours}`);
      facts.push({ kind: 'dealer', id: p.dealer.id, claim: p.dealer.business_hours });
    }
    if (parts.length > 0) push('store', `${parts.join('，')}。`, facts);
  }

  const greeting = greetingFor(p.account, p.persona);
  const closings: string[] = [];
  if (p.appointment_requested || p.appointment) {
    const when = p.appointment?.time_text ?? p.slots.appointment_time_text ?? null;
    // times with digits could read as unverifiable date claims; they are confirmed by a human instead
    closings.push(
      when && !/[0-9０-９]/.test(when)
        ? `${when}到店的话我们会提前为您安排接待，出发前可以再和我确认一下～`
        : '到店时间我们再和您确认一下，提前为您安排接待～',
    );
  }
  if (p.memory?.clarification_fields?.length) {
    const labels = { model: '当前想了解的车型', model_year: '年款', trim: '配置版本', usage: '主要用车场景' };
    closings.push(`请确认${p.memory.clarification_fields.map(f => labels[f]).join('、')}，我再按您的新需求核实～`);
  }
  if (p.contact_acquired) closings.push('收到您的联系方式，销售顾问会尽快与您联系～');

  if (segments.length === 0 && closings.length === 0) {
    if (!p.first_inbound) return null;
    const text = applyVoicePronoun(`${greeting}请问您想了解哪款车型？预算和计划购车时间方便说一下吗？我按门店资料帮您核实～`, getAccountVoice(ctx, p.account.id));
    return { text, facts: [], answered: [], skipped: [], ...(p.memory ? { grounding: replyGrounding(p.memory, [], []) } : {}) };
  }

  const included: typeof segments = [];
  const skipped: string[] = [];
  const fallbackClosing = '还有其他想了解的随时问我～';
  const lengthOf = (segs: typeof segments, closing: string[]) =>
    [...greeting].length + segs.reduce((n, s) => n + [...s.text].length, 0) + closing.reduce((n, c) => n + [...c].length, 0);
  for (const seg of segments) {
    const reserve = skipped.length > 0 || included.length + 1 < segments.length ? ['其余细节我整理后再单独发您～'] : [];
    if (lengthOf([...included, seg], [...closings, ...reserve]) <= DM_MAX_LENGTH) included.push(seg);
    else skipped.push(seg.kind);
  }
  let followUpInvitation = false;
  if (ctx.automaticMessaging?.enabled && p.memory && included.length > 0 && !grounded?.handoff && !p.lead.contact.phone && !p.lead.contact.wechat && !p.contact_acquired) {
    const history = ctx.db.all<{ direction: string; content: string; status: string; grounding: string | null }>(`SELECT m.direction,m.content,m.status,m.grounding FROM conversation_messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.lead_id=?`, p.lead.id);
    const invited = history.some(m => m.direction === 'outbound' && ['sent','sent_manually'].includes(m.status) && ((m.grounding && (JSON.parse(m.grounding) as ConversationReplyGrounding).follow_up_invitation === 'voluntary_follow_up') || /如果[您你]愿意，可通过留资卡/.test(m.content)));
    const refused = history.some(m => m.direction === 'inbound' && /(?:不想|不愿|不方便|不留|不给|不要|不需要|暂不|拒绝).{0,12}(?:联系|留资|微信|电话|号码|顾问|跟进)|(?:微信|电话|号码|留资|顾问|跟进).{0,10}(?:不想|不愿|不方便|不给|不留|不要|拒绝)/.test(m.content));
    const invitation = '您是否需要顾问继续跟进？也可以继续在这里聊。';
    if (!invited && !refused && lengthOf(included, [...closings, invitation]) <= DM_MAX_LENGTH) {
      closings.push(invitation);
      followUpInvitation = true;
    }
  }
  const closing = [...closings];
  if (skipped.length > 0) {
    const labels = [...new Set(skipped.map((k) => FACT_KIND_LABELS[k] ?? k))].join('、');
    const line = `${labels}我整理后再单独发您～`;
    if (lengthOf(included, [...closing, line]) <= DM_MAX_LENGTH) closing.push(line);
  } else if (closing.length === 0 && lengthOf(included, [fallbackClosing]) <= DM_MAX_LENGTH) {
    closing.push(fallbackClosing);
  }
  // 账号语言风格: say 你 or 您 the way this account itself says it (only when its own notes settle the question).
  const text = applyVoicePronoun(`${greeting}${included.map((s) => s.text).join('')}${closing.join('')}`, getAccountVoice(ctx, p.account.id));
  const facts = new Map<string, FactRef>();
  for (const s of included) for (const f of s.facts) facts.set(`${f.kind}:${f.id}:${f.claim}`, f);
  const includedIds: string[] = [];
  if (p.memory && grounded) for (const question of p.memory.questions.filter(q => q.message_id === p.memory!.latest_message_id)) {
    const parts = grounded.segments.filter(s => s.question_id === question.id);
    if (parts.length && parts.every(part => included.some(s => s.text === part.text))) {
      if (question.status === 'ready') includedIds.push(question.id);
    } else if (question.status === 'ready') question.status = 'deferred';
  }
  return { text, facts: [...facts.values()], answered: [...new Set(included.map((s) => s.kind))], skipped: [...new Set(skipped)],
    ...(p.memory && grounded ? { grounding: { ...replyGrounding(p.memory, grounded.retrievals, includedIds), ...(followUpInvitation ? { follow_up_invitation: 'voluntary_follow_up' as const } : {}) }, handoff: grounded.handoff || skipped.length || p.memory.handoff.status === 'open' ? summarizeHandoff(p.memory) : null } : {}) };
}

export interface ReplyCheck {
  passed: boolean;
  issues: string[];
}

/** Dealer-fact verification + DM platform rules for a customer-facing reply. */
export function checkReply(ctx: AppContext, dealerId: string, text: string, facts: FactRef[]): ReplyCheck {
  const claims = verifyClaims(ctx, dealerId, text, facts);
  const rules = checkPlatformRules(text, { prohibited: getProhibitedClaims(ctx, dealerId), max_length: DM_MAX_LENGTH, channel: 'dm' });
  const issues = [...claims.issues, ...rules.issues.map((i) => (i.quote ? `${i.message}（“${i.quote}”）` : i.message))];
  return { passed: claims.passed && rules.passed, issues };
}

/** Blocking checks before any reply leaves the system (auto, approved or recorded as sent by hand). */
function guardReply(ctx: AppContext, p: { lead: Lead; account: XhsAccount; text: string; facts: FactRef[] }): void {
  if (leadSuppressed(ctx, p.lead))
    throw new PolicyError('contact_suppressed', '该用户已在勿扰名单中，不能再发送任何消息', { lead_id: p.lead.id });
  const assignment = getActiveAssignment(ctx, p.lead.id);
  if (assignment && assignment.account_id !== p.account.id)
    throw new PolicyError('not_owner', '只有线索的负责账号可以回复该客户', { lead_id: p.lead.id, owner_account_id: assignment.account_id });
  const operable = isAccountOperable(ctx, p.account.id);
  if (!operable.ok && operable.blocking) throw new PolicyError('account_blocked', operable.reason, { account_id: p.account.id });
  const check = checkReply(ctx, p.lead.dealer_id, p.text, p.facts);
  if (!check.passed)
    throw new PolicyError('reply_verification_failed', `回复未通过事实/合规校验：${check.issues.join('；')}`, { issues: check.issues });
}

/** Persist a provider-confirmed send. */
function finalizeSent(ctx: AppContext, message: ConversationMessage, providerMessageId: string, actor: string): ConversationMessage {
  return ctx.db.tx(() => {
    const conv = ctx.db.table('conversations').require(message.conversation_id);
    const updated = ctx.db.table('conversation_messages').update(message.id, { status: 'sent', provider_message_id: providerMessageId, provider_account_id: conv.account_id });
    markQuestionsAnswered(ctx, updated);
    ctx.db.table('conversations').update(conv.id, { ai_turns: conv.ai_turns + 1, last_message_at: later(conv.last_message_at, ctx.clock.iso()) });
    ctx.audit.event({
      actor,
      action: 'reply.sent',
      entity_type: 'conversation_message',
      entity_id: message.id,
      details: { conversation_id: conv.id, provider_message_id: providerMessageId },
    });
    refreshNextAction(ctx, conv.lead_id);
    return updated;
  });
}

/** Durable reply state: rowid breaks ties under the injected clock. */
export function replyDeliveryEvidence(ctx: AppContext, messageId: string): { action: string; details: Record<string, unknown> } | null {
  const row = ctx.db.get<{ action: string; details: string }>(`SELECT action, details FROM audit_events WHERE entity_type='conversation_message' AND entity_id=? AND action IN ('reply.approved','reply.send_started','reply.send_failed','reply.sent','reply.sent_manually') ORDER BY rowid DESC LIMIT 1`, messageId);
  return row ? { action: row.action, details: JSON.parse(row.details) as Record<string, unknown> } : null;
}

function requireReplyMutable(ctx: AppContext, id: string): void {
  const state = replyDeliveryEvidence(ctx, id);
  if (state?.action === 'reply.send_started') throw new PolicyError('reply_send_in_progress', '这条回复正在发送，请等待结果');
}

function requireReplyKnown(ctx: AppContext, id: string): void {
  requireReplyMutable(ctx, id);
  const state = replyDeliveryEvidence(ctx, id);
  if (state?.action === 'reply.send_failed' && state.details.status === 'REQUIRES_REVIEW') throw new PolicyError('reply_send_unknown', '发送结果尚未核实，请先到小红书核实再人工登记，不能重复发送或修改');
}

export async function sendReply(ctx: AppContext, messageId: string, actor: string): Promise<ConversationMessage> {
  return deliverReply(ctx, messageId, actor, false);
}

export async function sendAutomaticReply(ctx: AppContext, messageId: string): Promise<ConversationMessage> {
  requireAutomaticMessage(ctx, { kind: 'reply', id: messageId });
  return deliverReply(ctx, messageId, AUTOMATIC_ACTOR, true);
}

async function deliverReply(ctx: AppContext, messageId: string, actor: string, automatic: boolean): Promise<ConversationMessage> {
  if (ctx.workerScope) throw new PolicyError('worker_external_write_denied', '该任务不能发送私信');
  const who = requireText(actor, 'actor');
  requireReplyKnown(ctx, messageId);
  const original = pendingDraft(ctx, messageId);
  requireFreshReply(ctx, original.message, original.lead.dealer_id);
  const approval = replyDeliveryEvidence(ctx, messageId);
  if (!automatic && (approval?.action !== 'reply.approved' || approval.details.content !== original.message.content || approval.details.account_id !== original.account.id))
    throw new PolicyError('reply_not_approved', '请先审核这条回复');
  let report: Awaited<ReturnType<AppContext['xhs']['capabilities']>>;
  try { report = await ctx.xhs.capabilities(original.account.id); }
  catch (error) {
    if (!automatic) throw error;
    ctx.audit.event({ actor: who, action: 'reply.send_unavailable', entity_type: 'conversation_message', entity_id: messageId,
      details: { status: 'UNAVAILABLE', reason: '发送能力检查暂不可用', checked_at: ctx.clock.iso(), submitted: false } });
    return ctx.db.table('conversation_messages').require(messageId);
  }
  const current = pendingDraft(ctx, messageId);
  if (JSON.stringify(current) !== JSON.stringify(original) || JSON.stringify(replyDeliveryEvidence(ctx, messageId)) !== JSON.stringify(approval))
    throw new PolicyError('reply_changed', '回复或负责账号已发生变化，请刷新后重新确认');
  requireReplyKnown(ctx, messageId);
  requireFreshReply(ctx, current.message, current.lead.dealer_id);
  guardReply(ctx, { lead: current.lead, account: current.account, text: current.message.content, facts: current.message.fact_refs });
  requireAccountDuty(ctx, current.account.id, 'sales');
  if (automatic) requireAutomaticMessage(ctx, { kind: 'reply', id: messageId });
  if (report.capabilities.send_messages.status !== 'AVAILABLE') {
    const capability = report.capabilities.send_messages;
    ctx.audit.event({ actor: who, action: 'reply.send_unavailable', entity_type: 'conversation_message', entity_id: messageId,
      details: { status: capability.status, reason: capability.reason, checked_at: report.checked_at, submitted: false } });
    return current.message;
  }
  ctx.db.tx(() => {
    requireReplyKnown(ctx, messageId);
    requireAccountDuty(ctx, current.account.id, 'sales');
    requireAccountSendIdle(ctx, current.account.id);
    if (automatic) {
      requireAutomaticMessage(ctx, { kind: 'reply', id: messageId });
      ctx.audit.event({ actor: who, action: 'automatic.authorized', entity_type: 'conversation_message', entity_id: messageId, details: { account_id: current.account.id, content: current.message.content, cutover_at: ctx.automaticMessaging!.cutover_at, human_approved: false } });
    }
    ctx.audit.event({ actor: who, action: 'reply.send_started', entity_type: 'conversation_message', entity_id: messageId, details: { account_id: current.account.id } });
  });
  let result: Awaited<ReturnType<AppContext['xhs']['sendMessage']>>;
  try { result = await ctx.xhs.sendMessage(current.account.id, current.lead.platform_user_id, current.message.content); }
  catch { result = { ok: false, status: 'REQUIRES_REVIEW', reason: '发送过程被中断，请先核实', retryable: false }; }
  if (result.ok && typeof result.data.provider_message_id === 'string' && result.data.provider_message_id.trim())
    return finalizeSent(ctx, current.message, result.data.provider_message_id, who);
  ctx.audit.event({ actor: who, action: 'reply.send_failed', entity_type: 'conversation_message', entity_id: messageId,
    details: { status: result.ok ? 'REQUIRES_REVIEW' : result.status, reason: result.ok ? '未返回消息凭证，请先核实' : result.reason, retryable: !result.ok && result.status !== 'REQUIRES_REVIEW' && result.retryable === true } });
  refreshNextAction(ctx, current.lead.id);
  return ctx.db.table('conversation_messages').require(messageId);
}

function duplicateResult(ctx: AppContext, message: ConversationMessage): InboundResult {
  const conversation = ctx.db.table('conversations').require(message.conversation_id);
  return {
    conversation,
    message,
    lead: requireLead(ctx, conversation.lead_id),
    intents: message.intents,
    slots: conversation.slots,
    reply_draft: null,
    actions: ['duplicate_ignored'],
    duplicate: true,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Inbound processing
// ─────────────────────────────────────────────────────────────────────────────

function findInboundDuplicate(ctx: AppContext, accountId: string, providerMessageId: string, peerId: string): ConversationMessage | undefined {
  // Resolve via the conversation as well as the raw ID: legacy rows retain their original provider IDs.
  const row = ctx.db.get<{ id: string; direction: string; platform_user_id: string }>(
    `SELECT m.id, m.direction, l.platform_user_id FROM conversation_messages m
     JOIN conversations c ON c.id = m.conversation_id JOIN leads l ON l.id = c.lead_id
     WHERE c.account_id = ? AND m.provider_message_id = ?`, accountId, providerMessageId,
  );
  if (!row) return undefined;
  if (row.direction !== 'inbound' || row.platform_user_id !== peerId)
    throw new PolicyError('inbox_message_conflict', 'provider message ID conflicts with another peer or direction');
  return ctx.db.table('conversation_messages').require(row.id);
}

export async function processInboundMessage(ctx: AppContext, rawInput: InboundMessageInput, options: { deferAutomaticDispatch?: boolean } = {}): Promise<InboundResult> {
  // All ingestion is synchronous. Roll back evidence, contact, qualification, drafts and audits together
  // so a late failure cannot leave an inbound row which would poison duplicate recovery.
  const result = ctx.db.tx(() => processInboundMessageSync(ctx, rawInput));
  if (!options.deferAutomaticDispatch && !result.duplicate && ctx.automaticMessaging?.enabled) {
    await dispatchAutomaticMessages(ctx, rawInput.account_id);
    return finish(ctx, result.conversation.id, result.message, result.lead.id, result.intents, result.reply_draft, result.actions, result.duplicate);
  }
  return result;
}

function processInboundMessageSync(ctx: AppContext, rawInput: InboundMessageInput, authorizedPoll = false): InboundResult {
  const input = inboundValidator(rawInput, 'input');
  if (input.provider_sequence && (!/^[1-9][0-9]{0,18}$/.test(input.provider_sequence) || BigInt(input.provider_sequence) > 9223372036854775807n || input.source !== 'provider' || !input.provider_message_id)) throw new ValidationError('input.provider_sequence', 'invalid verified sequence');
  const content = input.content.trim();
  if (!content) throw new ValidationError('input.content', 'expected non-empty text');
  const account = requireAccount(ctx, input.account_id);
  // Only an authorized inbox read can persist its in-flight response after grant revocation.
  if (!authorizedPoll || ctx.workerScope || account.removed_at) requireAccountDuty(ctx, account.id, 'sales');
  const dealer = getDealer(ctx, account.dealer_id);
  const tz = dealer.settings.timezone;
  const actor = input.actor ?? (input.source === 'manual' ? 'operator:console' : AGENT_ACTOR);
  // a provider clock slightly ahead of ours must not drop the message: future timestamps are clamped to now
  const statedAt = toIso(input.received_at, 'input.received_at');
  const receivedAt = statedAt && Date.parse(statedAt) <= ctx.clock.now().getTime() ? statedAt : ctx.clock.iso();
  const historyAfter = toIso(input.history_after, 'input.history_after');
  if (historyAfter && Date.parse(historyAfter) > Date.parse(receivedAt)) throw new ValidationError('input.history_after', 'history lower bound is after the message observation');
  const providerMessageId = input.provider_message_id ?? null;
  const messages = ctx.db.table('conversation_messages');
  const conversations = ctx.db.table('conversations');

  if (providerMessageId) {
    const dup = findInboundDuplicate(ctx, account.id, providerMessageId, input.platform_user_id);
    if (dup) {
      if (input.provider_sequence) {
        const order = ctx.db.get<{ provider_sequence: string }>('SELECT provider_sequence FROM inbox_message_order WHERE message_id=?', dup.id);
        if (order && order.provider_sequence !== input.provider_sequence) throw new ValidationError('input.provider_sequence', 'message sequence changed');
        ctx.db.run('INSERT OR IGNORE INTO inbox_message_order(message_id,provider_sequence,observed_at) VALUES (?,?,?)', dup.id, input.provider_sequence, toIso(input.observed_at, 'input.observed_at') ?? receivedAt);
      }
      return duplicateResult(ctx, dup);
    }
  }
  const managed = managedAccountFor(ctx, account.group_id, input.platform_user_id);
  if (managed)
    throw new PolicyError('managed_account_identity', 'the sender is one of our own managed Xiaohongshu accounts', {
      platform_user_id: input.platform_user_id,
      account_id: managed.id,
    });

  const existingLead = findLeadByIdentity(ctx, account.group_id, input.platform_user_id);
  if (existingLead && !providerMessageId) {
    const conv = conversations.findOne({ lead_id: existingLead.id, account_id: account.id });
    if (conv) {
      const key = normalizeText(content);
      const t = Date.parse(receivedAt);
      const recent = messages
        .findMany({ conversation_id: conv.id, direction: 'inbound' }, { orderBy: 'created_at DESC', limit: 20 })
        .find((m) => normalizeText(m.content) === key && Math.abs(Date.parse(m.created_at) - t) <= MANUAL_DUPLICATE_WINDOW_MS);
      if (recent) return duplicateResult(ctx, recent);
    }
  }

  // Snapshot retained evidence before this inbound adds its own signal. Never seed from merged lead intent.
  const retainedSignals = existingLead?.dealer_id === dealer.id
    ? ctx.db.table('lead_signals').findMany({ lead_id: existingLead.id }, { orderBy: 'signal_at ASC' }).filter(s => Date.parse(s.signal_at) <= Date.parse(receivedAt) && ['post', 'comment'].includes(s.source_type)) : [];

  // 1. lead identity + reply signal (merges intent, re-scores; creates a lead for a new user who wrote to us)
  const profile = getDealerProfile(ctx, dealer.id);
  const detection = detectIntentRules(content, { source_type: 'reply', author_nickname: input.username ?? null }, profile);
  const upsert = upsertLeadFromSignal(ctx, {
    dealer_id: existingLead?.dealer_id ?? dealer.id,
    identity: {
      platform_user_id: input.platform_user_id,
      username: input.username?.trim() || existingLead?.username || input.platform_user_id,
    },
    signal: { source_type: 'reply', content, signal_at: receivedAt, detection },
  });
  let lead = upsert.lead;
  const actions: string[] = [];
  if (upsert.created) actions.push('lead_created');
  const suppressedBefore = leadSuppressed(ctx, lead);
  const assignment = getActiveAssignment(ctx, lead.id);
  const ownedByOther = !!assignment && assignment.account_id !== account.id;

  // 2. conversation + inbound message
  const existingConv = conversations.findOne({ lead_id: lead.id, account_id: account.id });
  const firstInbound = !existingConv || messages.count({ conversation_id: existingConv.id, direction: 'inbound' }) === 0;
  const nluOpts = { now: new Date(receivedAt), tz, carried_models: profile.models, carried_trims: profile.trims };
  const initialSignals: NonNullable<ConversationMemory['initial_signals']> = [];
  let initialSlots: ConversationSlots = {};
  if (firstInbound && !existingConv?.memory && !Object.keys(existingConv?.slots ?? {}).length) {
    for (const signal of retainedSignals) {
      const candidate = extractSlots(signal.content, { ...nluOpts, now: new Date(signal.signal_at), previous: initialSlots });
      // Initial vehicle context must belong to this store's carried line-up; later inbound corrections own memory.
      if (candidate.model && (!profile.models.includes(candidate.model) || !dealer.brands.some(b => normalizeText(b) === normalizeText(candidate.brand ?? '')))) {
        delete candidate.model; delete candidate.brand; delete candidate.trim; delete candidate.model_year;
      }
      initialSlots = candidate;
      initialSignals.push({ signal_id: signal.id, at: signal.signal_at, content: signal.content, slots: candidate });
    }
  }
  const analysis = analyzeConversationMessage(content, { ...nluOpts, previous: existingConv?.memory?.current ?? (Object.keys(existingConv?.slots ?? {}).length ? existingConv!.slots : initialSlots) });
  const extracted = extractSlots(content, nluOpts);
  const intents = analysis.intents;
  const now = ctx.clock.iso();

  let persisted: { conversation: Conversation; message: ConversationMessage };
  try {
    persisted = ctx.db.tx(() => {
      let conversation =
        conversations.findOne({ lead_id: lead.id, account_id: account.id }) ??
        conversations.insert({
          id: newId('conv'),
          lead_id: lead.id,
          account_id: account.id,
          status: 'open',
          slots: {},
          ai_turns: 0,
          needs_human: false,
          handoff_reason: null,
          last_message_at: receivedAt,
          created_at: now,
          updated_at: now,
        });
      const message = messages.insert({
        id: newId('msg'),
        conversation_id: conversation.id,
        direction: 'inbound',
        content,
        intents,
        extracted,
        status: 'received',
        fact_refs: [],
        provider_message_id: providerMessageId,
        provider_account_id: account.id,
        engine: 'rules',
        created_at: receivedAt,
      });
      if (input.provider_sequence) ctx.db.run('INSERT INTO inbox_message_order(message_id,provider_sequence,observed_at) VALUES (?,?,?)', message.id, input.provider_sequence, toIso(input.observed_at, 'input.observed_at') ?? receivedAt);
      conversation = conversations.update(conversation.id, {
        last_message_at: later(conversation.last_message_at, receivedAt),
      });
      ctx.audit.event({
        actor,
        action: 'conversation.message_received',
        entity_type: 'conversation_message',
        entity_id: message.id,
        details: {
          conversation_id: conversation.id,
          lead_id: lead.id,
          account_id: account.id,
          source: input.source,
          provider_message_id: providerMessageId,
          history_baseline: input.history_baseline === true,
          history_after: historyAfter ?? null,
          signal_id: upsert.signal?.id ?? null,
          intents,
        },
      });
      return { conversation, message };
    });
  } catch (err) {
    if (providerMessageId && isUniqueViolation(err)) {
      const dup = findInboundDuplicate(ctx, account.id, providerMessageId, input.platform_user_id);
      if (dup) return duplicateResult(ctx, dup);
    }
    throw err;
  }
  const { message } = persisted;
  let conversation = persisted.conversation;
  if (initialSignals.length) {
    const memory = getConversationMemory(ctx, conversation.id);
    memory.current = initialSlots;
    memory.initial_signals = initialSignals;
    saveMemory(ctx, conversation.id, memory);
  }
  const remembered = rememberInbound(ctx, conversation, message, analysis.slots);
  conversation = conversations.require(conversation.id);
  const setHandoff = (reason: string, questionsOnly = false) => {
    handoffMemory(ctx, conversation.id, reason, questionsOnly);
    const handoff = getConversationMemory(ctx, conversation.id).handoff;
    conversation = conversations.update(conversation.id, { needs_human: true, handoff_reason: handoff.reasons?.join('；') || handoff.summary, status: 'handed_off' });
    actions.push(`handoff:${reason}`);
  };
  const recordDecision = (output: Record<string, unknown>, confidence: number) =>
    ctx.audit.decision({
      agent: CONVERSATION_AGENT,
      skill: SKILL,
      decision_type: 'conversation_reply',
      subject_type: 'conversation',
      subject_id: conversation.id,
      inputs: { message_id: message.id, content, source: input.source, account_id: account.id, lead_id: lead.id, intents, first_inbound: firstInbound },
      evidence: analysis.evidence.map((e): Evidence => ({ ...e, source_ref: message.id })),
      output: { ...output, actions },
      confidence,
      engine: 'rules',
    });

  // 3. do-not-contact users who write back: stored, handed to a human, no AI reply
  if (suppressedBefore) {
    setHandoff(HANDOFF_REASONS.suppressed_inbound);
    recordDecision({ reply: null, reason: 'suppressed_user' }, 0.9);
    refreshNextAction(ctx, lead.id);
    return finish(ctx, conversation.id, message, lead.id, intents, null, actions, false);
  }

  advance(ctx, lead, 'REPLIED', `客户回复私信：“${truncate(content, 40)}”`, actor, actions);

  // 4. refusal → global do-not-contact across every managed account
  if (intents.includes('not_interested')) {
    const result = suppressContact(ctx, {
      platform_user_id: lead.platform_user_id,
      reason: `用户回复：“${truncate(content, 60)}”`,
      source: `conversation:${conversation.id}`,
      actor: AGENT_ACTOR,
    });
    actions.push('contact_suppressed');
    if (result.outreach_cancelled.length > 0) actions.push(`outreach_cancelled:${result.outreach_cancelled.length}`);
    recordDecision({ reply: null, reason: 'not_interested', suppression_id: result.suppression.id, outreach_cancelled: result.outreach_cancelled }, 0.9);
    return finish(ctx, conversation.id, message, lead.id, intents, null, actions, false);
  }

  // 5. voluntarily provided contact
  const contact = detectContactInfo(content);
  // Extraction is evidence, not authority to choose among conflicting/corrected numbers.
  if ((contact.phone || contact.wechat) && (/不是|改成|改为|留错|填错|撤回|别人的|他人的/.test(content) || contactPhoneCandidates(content).length > 1)) {
    if (!remembered.stale) setHandoff('联系方式需核对，请核实原话后更正客户记录');
    recordDecision({ reply: null, reason: 'contact_needs_review', extracted_contact: contact }, 0.9);
    refreshNextAction(ctx, lead.id);
    return finish(ctx, conversation.id, message, lead.id, intents, null, actions, false);
  }
  // A failed older message can be replayed after a newer message succeeded. Keep its evidence,
  // but never rewind independently recorded contact facts (including an operator's correction).
  for (const field of ['phone', 'wechat'] as const) {
    const provenance = lead.contact.provenance?.[field];
    // Shared legacy metadata belongs only to fields actually present; a newer phone is not
    // evidence that an absent WeChat field was changed. Cleared fields retain their provenance.
    if (!provenance && !lead.contact[field]) continue;
    const currentAt = provenance?.source === 'operator' ? provenance.recorded_at : provenance?.provided_at ?? lead.contact.provided_at;
    const sourceOrder = provenance?.source === 'conversation' && provenance.reference
      ? ctx.db.get<{ provider_sequence: string; conversation_id: string }>(`SELECT o.provider_sequence,m.conversation_id FROM inbox_message_order o
        JOIN conversation_messages m ON m.id=o.message_id WHERE o.message_id=?`, provenance.reference) : undefined;
    // Sequence numbers are comparable only within the same account/customer thread.
    // A later model discussion does not make an intervening phone update obsolete.
    const olderThanField = input.provider_sequence && sourceOrder?.conversation_id === message.conversation_id
      ? BigInt(input.provider_sequence) <= BigInt(sourceOrder.provider_sequence)
      : Boolean(currentAt && Date.parse(currentAt) > Date.parse(receivedAt));
    if (contact[field] && (olderThanField || (remembered.stale && provenance?.source === 'operator')
      || (input.history_baseline && (provenance?.source !== 'conversation' || sourceOrder?.conversation_id !== message.conversation_id)))) {
      delete contact[field];
      actions.push(`contact_stale_ignored:${field}`);
    }
  }
  let contactAcquired = Boolean(contact.phone || contact.wechat);
  if (contactAcquired) {
    lead = updateLeadContact(ctx, lead.id, contact, { dealer_id: lead.dealer_id, actor, reason: '客户在私信中主动留下联系方式', source: 'conversation', reference: message.id, provided_at: receivedAt });
    contactAcquired = (Object.keys(contact) as ('phone' | 'wechat')[]).some(field => lead.contact.provenance?.[field]?.reference === message.id);
    if (contactAcquired) ctx.audit.event({
      actor,
      action: 'lead.contact_acquired',
      entity_type: 'lead',
      entity_id: lead.id,
      details: { message_id: message.id, fields: Object.keys(contact), source: 'conversation' },
    });
    if (contactAcquired) {
      advance(ctx, lead, 'CONTACT_ACQUIRED', '客户在私信中主动留下联系方式', actor, actions);
      actions.push('contact_acquired');
    }
  }

  if (remembered.stale) {
    actions.push('older_message_recorded');
    recordDecision({ reply: null, reason: 'older_message_context_unchanged' }, 1);
    refreshNextAction(ctx, lead.id);
    return finish(ctx, conversation.id, message, lead.id, intents, null, actions, false);
  }

  const uncertainCutover = historyAfter && ctx.automaticMessaging?.enabled && ctx.automaticMessaging.cutover_at
    && Date.parse(historyAfter) <= Date.parse(ctx.automaticMessaging.cutover_at);
  if (input.history_baseline || uncertainCutover) {
    // Preserve historical questions as explicit deferred work; they must not turn
    // the next genuinely new question into a fresh historical response request.
    for (const question of remembered.memory.questions) if (question.message_id === message.id) question.status = 'deferred';
    saveMemory(ctx, conversation.id, remembered.memory);
    actions.push('historical_baseline_recorded');
    recordDecision({ reply: null, reason: 'first_thread_history_baseline' }, 1);
    refreshNextAction(ctx, lead.id);
    return finish(ctx, conversation.id, message, lead.id, intents, null, actions, false);
  }

  if (authorizedPoll && !hasSalesAuthorization(ctx, account.id)) {
    if (conversation.status !== 'closed') setHandoff('账号缺少销售跟进职责，请人工处理这条私信');
    recordDecision({ reply: null, reason: 'sales_authorization_revoked' }, 1);
    refreshNextAction(ctx, lead.id);
    return finish(ctx, conversation.id, message, lead.id, intents, null, actions, false);
  }

  // Receiving fresh provider inbound establishes ownership before any dispatch, atomically with the message.
  // Existing assignments, historical/manual inbound, suppression and terminal leads are never claimed.
  if (ctx.automaticMessaging?.enabled && input.source === 'provider' && !assignment) {
    initializeAutomaticMessaging(ctx);
    if (assignInboundReceiver(ctx, message.id)) actions.push('receiver_assigned');
  }

  // 6. appointment intent
  let appointment: Appointment | null = null;
  const appointmentRequested = extracted.appointment_intent === true;
  if (appointmentRequested && !isTerminalStage(requireLead(ctx, lead.id).stage)) {
    appointment = upsertAppointment(ctx, {
      lead_id: lead.id,
      account_id: account.id,
      conversation_id: conversation.id,
      time_text: extracted.appointment_time_text ?? null,
      scheduled_for: extracted.appointment_at ?? null,
      vehicle_interest: vehicleInterestFor(ctx, requireLead(ctx, lead.id), analysis.slots),
      actor: AGENT_ACTOR,
    });
    actions.push('appointment_proposed');
  } else {
    appointment = getActiveAppointment(ctx, lead.id) ?? null;
  }

  // 7. sales qualification
  const qualification = qualifyLead(ctx, lead.id);
  if (qualification.sales_qualified) actions.push('sales_qualified');
  lead = requireLead(ctx, lead.id);

  // 8. hand-off rules
  const maxTurns = dealer.settings.max_ai_conversation_turns;
  let handoff: string | null = null;
  if (ownedByOther) handoff = HANDOFF_REASONS.non_owner;
  else if (isTerminalStage(lead.stage)) handoff = HANDOFF_REASONS.closed_lead;
  else if (NEGOTIATION_RE.test(content.normalize('NFKC'))) handoff = HANDOFF_REASONS.negotiation;
  else if (!ctx.automaticMessaging?.enabled && conversation.ai_turns >= maxTurns) handoff = `${HANDOFF_REASONS.turn_limit}（${maxTurns}轮）`;
  if (handoff) {
    setHandoff(handoff);
    recordDecision({ reply: null, needs_human: true, handoff_reason: handoff, qualification }, 0.8);
    refreshNextAction(ctx, lead.id);
    return finish(ctx, conversation.id, message, lead.id, intents, null, actions, false);
  }

  // 9. fact-grounded reply draft
  const persona = ensurePersona(ctx, account);
  const plan = composeReply(ctx, {
    dealer,
    account,
    persona,
    lead,
    slots: remembered.memory.current,
    memory: remembered.memory,
    intents,
    content,
    appointment,
    appointment_requested: appointmentRequested,
    contact_acquired: contactAcquired,
    first_inbound: firstInbound,
  });
  if (!plan) {
    recordDecision({ reply: null, reason: 'no_reply_needed', qualification }, 0.6);
    refreshNextAction(ctx, lead.id);
    return finish(ctx, conversation.id, message, lead.id, intents, null, actions, false);
  }
  const check = checkReply(ctx, dealer.id, plan.text, plan.facts);
  if (!check.passed) {
    for (const question of remembered.memory.questions) if (question.status === 'ready') question.status = 'deferred';
    saveMemory(ctx, conversation.id, remembered.memory);
    setHandoff(HANDOFF_REASONS.verification_failed);
    recordDecision({ reply: null, discarded_draft: plan.text, fact_refs: plan.facts, verification: check, needs_human: true }, 0.5);
    refreshNextAction(ctx, lead.id);
    return finish(ctx, conversation.id, message, lead.id, intents, null, actions, false);
  }
  let draft = messages.insert({
    id: newId('msg'),
    conversation_id: conversation.id,
    direction: 'outbound',
    content: plan.text,
    intents,
    extracted: {},
    grounding: plan.grounding ?? null,
    status: 'draft',
    fact_refs: plan.facts,
    provider_message_id: null,
    provider_account_id: account.id,
    engine: 'rules',
    created_at: later(ctx.clock.iso(), receivedAt),
  });
  if (plan.grounding) {
    for (const question of remembered.memory.questions) if (plan.grounding.question_ids.includes(question.id)) question.draft_id = draft.id;
    saveMemory(ctx, conversation.id, remembered.memory);
  }
  if (plan.handoff) setHandoff(plan.handoff, true);
  // An open human handoff remains open until an explicit operator resolution.
  actions.push('reply_drafted');

  // This synchronous generation phase never sends; optional dispatch happens after the commit.
  const autoSend = { attempted: false, reason: ctx.automaticMessaging?.enabled ? '入站提交后由自动调度器检查发送' : '等待人工审核并确认发送' };
  recordDecision(
    {
      draft_message_id: draft.id,
      reply: draft.content,
      status: draft.status,
      fact_refs: draft.fact_refs,
      answered: plan.answered,
      skipped: plan.skipped,
      verification: check,
      auto_send: autoSend,
      qualification,
    },
    plan.facts.length > 0 ? 0.8 : 0.65,
  );
  refreshNextAction(ctx, lead.id);
  return finish(ctx, conversation.id, message, lead.id, intents, draft, actions, false);
}

function finish(
  ctx: AppContext,
  conversationId: string,
  message: ConversationMessage,
  leadId: string,
  intents: ConversationIntent[],
  draft: ConversationMessage | null,
  actions: string[],
  duplicate: boolean,
): InboundResult {
  const conversation = ctx.db.table('conversations').require(conversationId);
  return {
    conversation,
    message: ctx.db.table('conversation_messages').require(message.id),
    lead: requireLead(ctx, leadId),
    intents,
    slots: conversation.slots,
    reply_draft: draft ? ctx.db.table('conversation_messages').require(draft.id) : null,
    actions,
    duplicate,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Human review path
// ─────────────────────────────────────────────────────────────────────────────

function pendingDraft(ctx: AppContext, messageId: string): { message: ConversationMessage; conversation: Conversation; lead: Lead; account: XhsAccount } {
  const message = ctx.db.table('conversation_messages').get(requireText(messageId, 'message_id'));
  if (!message) throw new NotFoundError('conversation_message', messageId);
  if (message.direction !== 'outbound' || message.status !== 'draft')
    throw new PolicyError('reply_not_pending', `message is ${message.direction}/${message.status}, not a pending reply draft`, {
      message_id: message.id,
    });
  const conversation = ctx.db.table('conversations').require(message.conversation_id);
  if (conversation.status === 'closed') throw new PolicyError('conversation_closed', '对话已关闭，不能再操作回复');
  return { message, conversation, lead: requireLead(ctx, conversation.lead_id), account: requireAccount(ctx, conversation.account_id) };
}

/** Review only; authority is bound to the exact saved content. */
export async function approveReply(ctx: AppContext, messageId: string, actor: string, editedText?: string): Promise<ConversationMessage> {
  const who = requireText(actor, 'actor');
  requireReplyKnown(ctx, messageId);
  const { message, lead, account } = pendingDraft(ctx, messageId);
  requireFreshReply(ctx, message, lead.dealer_id);
  const text = editedText !== undefined ? requireText(editedText, 'edited_text') : message.content;
  guardReply(ctx, { lead, account, text, facts: message.fact_refs });
  return ctx.db.tx(() => {
    const current = text !== message.content ? ctx.db.table('conversation_messages').update(message.id, { content: text, engine: 'human' }) : message;
    ctx.audit.event({ actor: who, action: 'reply.approved', entity_type: 'conversation_message', entity_id: message.id,
      details: { content: text, account_id: account.id, manual_send_required: true } });
    refreshNextAction(ctx, lead.id);
    return current;
  });
}

/** A human sent the draft in the Xiaohongshu app: blocking checks are re-run, then `sent_manually` + `sent_by`. */
export function markReplySentManually(ctx: AppContext, messageId: string, actor: string): ConversationMessage {
  const who = requireText(actor, 'actor');
  requireReplyMutable(ctx, messageId);
  const { message, conversation, lead, account } = pendingDraft(ctx, messageId);
  const delivery = replyDeliveryEvidence(ctx, messageId);
  // Historical unknown delivery is reconciled as historical fact, even if customer context moved on.
  // Never let stale-draft rejection strand a durable unknown attempt.
  if (!(delivery?.action === 'reply.send_failed' && delivery.details.status === 'REQUIRES_REVIEW')) requireFreshReply(ctx, message, lead.dealer_id);
  guardReply(ctx, { lead, account, text: message.content, facts: message.fact_refs });
  return ctx.db.tx(() => {
    const at = ctx.clock.iso();
    const updated = ctx.db.table('conversation_messages').update(message.id, { status: 'sent_manually', sent_by: who });
    markQuestionsAnswered(ctx, updated);
    ctx.db.table('conversations').update(conversation.id, {
      ai_turns: conversation.ai_turns + 1,
      last_message_at: later(conversation.last_message_at, at),
    });
    ctx.audit.event({
      actor: who,
      action: 'reply.sent_manually',
      entity_type: 'conversation_message',
      entity_id: message.id,
      details: { conversation_id: conversation.id, lead_id: lead.id, account_id: account.id },
    });
    refreshNextAction(ctx, lead.id);
    return updated;
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Inbox polling
// ─────────────────────────────────────────────────────────────────────────────

interface InboxPollResult {
  status: CapabilityStatus;
  processed: number;
  reason: string;
  deferred?: true;
  coverage?: XhsInboxResult['coverage'];
}

const activeInboxPolls = new WeakMap<AppContext['db'], Map<string, Promise<InboxPollResult>>>();

export async function pollInbox(ctx: AppContext, accountId: string, options: { respectBackoff?: boolean } = {}): Promise<InboxPollResult> {
  const account = requireAccount(ctx, accountId);
  if (ctx.workerScope || account.status !== 'active' || !hasSalesAuthorization(ctx, accountId)) {
    return { status: 'UNAVAILABLE', processed: 0, reason: '账号未启用或缺少销售跟进职责' };
  }
  let polls = activeInboxPolls.get(ctx.db);
  if (!polls) {
    polls = new Map();
    activeInboxPolls.set(ctx.db, polls);
  }
  const active = polls.get(accountId);
  if (active) return active;
  const health = options.respectBackoff ? inboxPollHealth(ctx, accountId) : undefined;
  if (health?.next_attempt_at && health.next_attempt_at > ctx.clock.iso()) {
    return { status: health.status, processed: 0, reason: inboxPollReason(health.reason), deferred: true };
  }
  const run = pollInboxBatch(ctx, account).catch((): InboxPollResult => {
    ctx.db.tx(() => {
      recordInboxPollFailure(ctx, accountId, 'UNAVAILABLE', 'read_failed');
      invalidateInboxPeers(ctx, accountId);
    });
    return { status: 'UNAVAILABLE', processed: 0, reason: inboxPollReason('read_failed') };
  }).then(async result => {
    if (result.status === 'AVAILABLE' && ctx.automaticMessaging?.enabled && hasSalesAuthorization(ctx, accountId)) {
      await dispatchAutomaticMessages(ctx, accountId, 10, result.coverage?.checked_peer_ids);
    }
    return result;
  }).finally(() => polls.delete(accountId));
  polls.set(accountId, run);
  return run;
}

function auditInboxPoll(ctx: AppContext, accountId: string, coverage: XhsInboxResult['coverage'], fetched: number, processed: number, failures: number): void {
  ctx.audit.event({
    actor: AGENT_ACTOR,
    action: 'inbox.polled',
    entity_type: 'xhs_account',
    entity_id: accountId,
    details: { fetched, processed, failures, ...(coverage ? {
      discovery: coverage.discovery, requested_peers: coverage.requested_peer_ids.length,
      checked_peers: coverage.checked_peer_ids.length, failed_peers: coverage.failed_peer_ids.length,
      stranger_folder: coverage.discovery_evidence?.stranger_folder,
    } : {}) },
  });
}

async function pollInboxBatch(ctx: AppContext, account: XhsAccount): Promise<InboxPollResult> {
  holdInboxUntilCompleteRead(ctx, account.id);
  const checkpoint = ctx.db.get<{ last_message_at: string }>(
    'SELECT last_message_at FROM inbox_poll_checkpoints WHERE account_id = ?', account.id,
  );
  // Never infer a checkpoint from legacy messages: a newer row does not prove earlier messages completed.
  const since = checkpoint ? new Date(Date.parse(checkpoint.last_message_at) - INBOX_REPLAY_OVERLAP_MS).toISOString() : null;
  // The provider verifies the fresh sender and scoped peers on the endpoint lane.
  const res = await ctx.xhs.listInboundMessages(account.id, since);
  if (!res.ok) {
    const reason = res.failure_kind === 'session_challenge' ? 'challenge' : res.status === 'REQUIRES_AUTH' ? 'requires_auth' : 'read_failed';
    ctx.db.tx(() => {
      const scopedFailure = reason === 'read_failed' && Boolean(res.coverage?.failed_peer_ids.length);
      recordInboxPollFailure(ctx, account.id, res.status, reason, scopedFailure);
      if (res.coverage && scopedFailure) recordInboxCoverage(ctx, account.id, res.coverage);
      else invalidateInboxPeers(ctx, account.id);
      if (res.coverage?.discovery_evidence && reason === 'read_failed') auditInboxPoll(ctx, account.id, res.coverage, 0, 0, 0);
    });
    return { status: res.status, processed: 0, reason: inboxPollReason(reason), ...(res.coverage ? { coverage: res.coverage } : {}) };
  }
  const messages = [...res.data].sort((a, b) => {
    if (a.from_user_id !== b.from_user_id) return a.from_user_id.localeCompare(b.from_user_id);
    if (a.provider_sequence && b.provider_sequence) return BigInt(a.provider_sequence) < BigInt(b.provider_sequence) ? -1 : BigInt(a.provider_sequence) > BigInt(b.provider_sequence) ? 1 : 0;
    return Date.parse(a.sent_at) - Date.parse(b.sent_at);
  });
  let processed = 0;
  let failures = 0;
  const failedPeers = new Set<string>();
  let completedAt = checkpoint?.last_message_at ?? null;
  for (const m of messages) {
    try {
      if (m.account_id !== account.id) throw new ValidationError('inbox.account_id', 'message belongs to another account');
      if (!m.provider_message_id?.trim()) throw new ValidationError('inbox.provider_message_id', 'missing message ID');
      const sentAt = toIso(m.sent_at, 'inbox.sent_at');
      if (!sentAt) throw new ValidationError('inbox.sent_at', 'missing timestamp');
      const out = ctx.db.tx(() => processInboundMessageSync(ctx, {
        account_id: account.id,
        platform_user_id: m.from_user_id,
        username: m.from_nickname,
        content: m.content,
        received_at: m.sent_at,
        provider_sequence: m.provider_sequence,
        observed_at: m.observed_at,
        history_baseline: m.history_baseline,
        history_after: m.timestamp_source === 'observed' ? m.history_after : undefined,
        provider_message_id: m.provider_message_id,
        source: 'provider',
      }, true));
      if (!out.duplicate) processed++;
      const observationAt = toIso(m.observed_at, 'inbox.observed_at') ?? sentAt;
      const at = Date.parse(observationAt) > ctx.clock.now().getTime() ? ctx.clock.iso() : observationAt;
      completedAt = completedAt ? later(completedAt, at) : at;
    } catch {
      failures++;
      failedPeers.add(m.from_user_id);
    }
  }
  ctx.db.tx(() => {
    if (failures > 0) {
      recordInboxPollFailure(ctx, account.id, 'UNAVAILABLE', 'ingest_failed');
      if (!res.coverage) invalidateInboxPeers(ctx, account.id);
    } else {
      if (completedAt) {
        ctx.db.run(`INSERT INTO inbox_poll_checkpoints(account_id,last_message_at,updated_at) VALUES (?,?,?)
          ON CONFLICT(account_id) DO UPDATE SET
          last_message_at = MAX(inbox_poll_checkpoints.last_message_at, excluded.last_message_at), updated_at = excluded.updated_at`,
        account.id, completedAt, ctx.clock.iso());
      }
      recordInboxPollSuccess(ctx, account.id);
    }
    if (res.coverage) recordInboxCoverage(ctx, account.id, res.coverage, failedPeers);
    if (res.coverage && res.seed_replay) {
      const at = new Date(Math.min(Date.parse(res.coverage.checked_at), ctx.clock.now().getTime())).toISOString();
      for (const peer of res.seed_replay.peer_ids) {
        if (failedPeers.has(peer)) continue;
        // This acknowledges cached observations that made it through ingestion, not a fresh thread scan.
        ctx.db.run(`INSERT INTO inbox_seed_replay(account_id,sender_uid,peer_id,replayed_at) VALUES (?,?,?,?)
          ON CONFLICT(account_id,sender_uid,peer_id) DO UPDATE SET replayed_at=MAX(inbox_seed_replay.replayed_at,excluded.replayed_at)`,
        account.id, res.seed_replay.sender_user_id, peer, at);
      }
    }
    auditInboxPoll(ctx, account.id, res.coverage, messages.length, processed, failures);
  });
  if (failures > 0 && !res.coverage) return { status: 'UNAVAILABLE', processed, reason: inboxPollReason('ingest_failed') };
  const scope = res.coverage?.discovery === 'partial_conversation_list' ? '（收件箱仅检查了部分范围）'
    : res.coverage?.discovery === 'known_peers_only' ? '（仅已知客户，未核查完整收件箱）' : '';
  return { status: 'AVAILABLE', processed, reason: `处理${processed}条新私信${scope}`, ...(res.coverage ? { coverage: res.coverage } : {}) };
}

// ─────────────────────────────────────────────────────────────────────────────
// Console listing
// ─────────────────────────────────────────────────────────────────────────────

export interface ConversationListItem {
  conversation: Conversation;
  lead: { id: string; username: string; platform_user_id: string; stage: LeadStage; score: number; tier: ScoreTier; suppressed: boolean };
  account: { id: string; nickname: string; account_type: AccountType };
  last_message: ConversationMessage | null;
  pending_draft: ConversationMessage | null;
  message_count: number;
}

/** Conversations of a dealer's leads, those needing a human first, then most recent. */
export function listConversations(
  ctx: AppContext,
  q: { dealer_id: string; needs_human?: boolean; account_id?: string; limit?: number },
): ConversationListItem[] {
  const dealerId = requireText(q?.dealer_id, 'dealer_id');
  const limit = Math.min(500, Math.max(1, Math.floor(q.limit ?? 100)));
  const params: (string | number)[] = [dealerId];
  let where = 'l.dealer_id = ?';
  if (q.needs_human !== undefined) {
    where += ' AND c.needs_human = ?';
    params.push(q.needs_human ? 1 : 0);
  }
  if (q.account_id) {
    where += ' AND c.account_id = ?';
    params.push(q.account_id);
  }
  const rows = ctx.db.all(
    `SELECT c.* FROM conversations c JOIN leads l ON l.id = c.lead_id WHERE ${where}
      ORDER BY c.needs_human DESC, c.last_message_at DESC LIMIT ${limit}`,
    ...params,
  );
  const messages = ctx.db.table('conversation_messages');
  return rows.map((row) => {
    const conversation = ctx.db.table('conversations').decode(row);
    const lead = requireLead(ctx, conversation.lead_id);
    const account = requireAccount(ctx, conversation.account_id);
    return {
      conversation,
      lead: {
        id: lead.id,
        username: lead.username,
        platform_user_id: lead.platform_user_id,
        stage: lead.stage,
        score: lead.score,
        tier: lead.tier,
        suppressed: lead.suppressed,
      },
      account: { id: account.id, nickname: account.nickname, account_type: account.account_type },
      last_message: messages.findOne({ conversation_id: conversation.id }, { orderBy: 'created_at DESC' }) ?? null,
      pending_draft: messages.findOne({ conversation_id: conversation.id, direction: 'outbound', status: 'draft' }, { orderBy: 'created_at DESC' }) ?? null,
      message_count: messages.count({ conversation_id: conversation.id }),
    };
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 聚光 私信API对接 lead intake
// ─────────────────────────────────────────────────────────────────────────────

export interface JuguangIngestResult {
  created: string[];
  updated: string[];
  suppressed_skipped: string[];
  rejected: { index: number; reason: string }[];
}

/**
 * Persist 聚光 lead records (parsed by `parseJuguangLeadPush`). Phone / WeChat were voluntarily provided through the
 * official 留资 flow and are stored on the lead (→ CONTACT_ACQUIRED). Do-not-contact users are skipped entirely.
 */
export function ingestJuguangLeads(ctx: AppContext, leads: JuguangLead[], opts: { dealer_id: string; actor: string }): JuguangIngestResult {
  if (!Array.isArray(leads)) throw new ValidationError('leads', 'expected an array of 聚光 lead records');
  const dealer = getDealer(ctx, requireText(opts?.dealer_id, 'dealer_id'));
  const actor = requireText(opts.actor, 'actor');
  const profile = getDealerProfile(ctx, dealer.id);
  const out: JuguangIngestResult = { created: [], updated: [], suppressed_skipped: [], rejected: [] };

  leads.forEach((record, index) => {
    try {
      const identity = record?.platform_user_id?.trim() || record?.red_id?.trim();
      if (!identity) {
        out.rejected.push({ index, reason: '缺少用户标识（user_id / 小红书号）' });
        return;
      }
      if (managedAccountFor(ctx, dealer.group_id, identity)) {
        out.rejected.push({ index, reason: '该标识属于本集团托管的小红书账号' });
        return;
      }
      if (isSuppressed(ctx, identity, PLATFORM)) {
        out.suppressed_skipped.push(identity);
        return;
      }
      const text = [record.remark, record.tags.length > 0 ? `线索标签：${record.tags.join('、')}` : null]
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .join('\n');
      const content = text || `聚光私信留资线索：${record.nickname ?? identity}`;
      const detection: IntentDetection = text
        ? detectIntentRules(text, { source_type: 'import', author_nickname: record.nickname }, profile)
        : { is_purchase_signal: false, intent: {}, evidence: [], transaction_questions: [], strength: 0, negative: false, engine: 'rules' };
      const city = record.city?.replace(/市$/u, '') || null;
      const province = record.province?.replace(/省$/u, '') || (city ? CITY_PROVINCE[city] : undefined) || null;
      if (city && !detection.intent.location) detection.intent = { ...detection.intent, location: city };
      if (province && !detection.intent.province) detection.intent = { ...detection.intent, province };
      const ownPost = record.note_id ? ctx.db.table('posts').findOne({ platform_note_id: record.note_id }) : undefined;

      const res = upsertLeadFromSignal(ctx, {
        dealer_id: dealer.id,
        identity: { platform_user_id: identity, username: record.nickname?.trim() || identity },
        signal: { source_type: 'import', content, signal_at: record.occurred_at ?? ctx.clock.iso(), detection },
        attributed_post_id: ownPost?.id ?? null,
      });
      let lead = res.lead;
      const contact = { ...(record.phone ? { phone: record.phone } : {}), ...(record.wechat ? { wechat: record.wechat } : {}) };
      if (contact.phone || contact.wechat) {
        lead = updateLeadContact(ctx, lead.id, contact, { dealer_id: lead.dealer_id, actor, reason: '聚光留资导入', source: 'juguang', provided_at: record.occurred_at ?? ctx.clock.iso() });
        const actions: string[] = [];
        advance(ctx, lead, 'CONTACT_ACQUIRED', '聚光私信留资（用户主动提供联系方式）', actor, actions);
      }
      ctx.audit.event({
        actor,
        action: 'lead.juguang_imported',
        entity_type: 'lead',
        entity_id: lead.id,
        details: {
          created: res.created,
          red_id: record.red_id,
          campaign_id: record.campaign_id,
          unit_id: record.unit_id,
          creative_id: record.creative_id,
          note_id: record.note_id,
          attributed_post_id: ownPost?.id ?? null,
          contact_fields: Object.keys(contact),
          operation: record.operation,
        },
      });
      refreshNextAction(ctx, lead.id);
      (res.created ? out.created : out.updated).push(lead.id);
    } catch (err) {
      if (err instanceof AppError) out.rejected.push({ index, reason: err.message });
      else throw err;
    }
  });
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// Skill
// ─────────────────────────────────────────────────────────────────────────────

export const CONVERSATION_ACTIONS = ['process_inbound', 'poll_inbox', 'approve_reply', 'send_reply', 'mark_sent_manually'] as const;

const skillInput = v.object({
  action: v.literal(CONVERSATION_ACTIONS),
  account_id: v.optional(v.string({ min: 1 })),
  platform_user_id: v.optional(v.string({ min: 1 })),
  username: v.optional(v.nullable(v.string({ max: 200 }))),
  content: v.optional(v.string({ min: 1, max: 5000 })),
  received_at: v.optional(v.string({ min: 1 })),
  provider_sequence: v.optional(v.string({ min: 1, max: 19 })),
  observed_at: v.optional(v.string({ min: 1 })),
  history_baseline: v.optional(v.boolean()),
  history_after: v.optional(v.string({ min: 1 })),
  provider_message_id: v.optional(v.nullable(v.string({ min: 1 }))),
  source: v.optional(v.literal(['provider', 'manual'] as const)),
  message_id: v.optional(v.string({ min: 1 })),
  edited_text: v.optional(v.string({ min: 1, max: 5000 })),
  actor: v.optional(v.string({ min: 1 })),
});
export type ConversationSkillInput = Infer<typeof skillInput>;

export const skill = defineSkill<ConversationSkillInput, unknown>({
  name: 'conversation',
  category: 'sales',
  agent: 'conversation-agent',
  description: '处理客户私信回复：意图与信息提取、勿扰、留资、预约、销售合格与基于门店真实数据的回复草稿；人工审核/手动发送；收件箱轮询',
  input: skillInput,
  async run(ctx, input) {
    switch (input.action) {
      case 'process_inbound':
        return processInboundMessage(ctx, {
          account_id: requireText(input.account_id, 'account_id'),
          platform_user_id: requireText(input.platform_user_id, 'platform_user_id'),
          username: input.username ?? null,
          content: requireText(input.content, 'content'),
          received_at: input.received_at,
          provider_sequence: input.provider_sequence,
          observed_at: input.observed_at,
          history_baseline: input.history_baseline,
          history_after: input.history_after,
          provider_message_id: input.provider_message_id ?? null,
          source: input.source ?? 'manual',
          actor: input.actor,
        });
      case 'poll_inbox':
        return pollInbox(ctx, requireText(input.account_id, 'account_id'));
      case 'send_reply':
        return sendReply(ctx, requireText(input.message_id, 'message_id'), requireText(input.actor, 'actor'));
      case 'approve_reply':
        return approveReply(ctx, requireText(input.message_id, 'message_id'), requireText(input.actor, 'actor'), input.edited_text);
      case 'mark_sent_manually':
        return markReplySentManually(ctx, requireText(input.message_id, 'message_id'), requireText(input.actor, 'actor'));
    }
  },
});
