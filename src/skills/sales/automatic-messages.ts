import type { AppContext } from '../../app/context.ts';
import type { Lead } from '../../core/types.ts';
import { hasSalesAuthorization } from '../../operator/account-duties.ts';
import { PolicyError } from '../../core/errors.ts';
import { addDays, startOfLocalDay } from '../../core/time.ts';
import { DM_SEND_IN_PROGRESS_MARK, DM_SEND_UNKNOWN_MARK } from '../../providers/xhs/dm-send.ts';
import { getActiveAssignment } from '../acquisition/account-assignment/index.ts';
import { effectiveOutreachPolicy } from '../operations/account-brain/index.ts';
import { isAccountOperable } from '../operations/account-health/index.ts';
import { isSuppressed } from '../operations/crm/index.ts';
import { checkReply, replyDeliveryEvidence, sendAutomaticReply } from './conversation/index.ts';
import { requireFreshReply } from './conversation/grounding.ts';
import { inboxPeerHoldReason } from './conversation/inbox-health.ts';
import { getConversationMemory } from './conversation/memory.ts';
import { runSendGuards } from './outreach/guards.ts';
import { sendAutomaticOutreach } from './outreach/index.ts';
import { requireAccountSendIdle } from './send-lock.ts';

export const AUTOMATIC_ACTOR = 'machine:automatic-messaging';
export type AutomaticMessage = { kind: 'outreach' | 'reply'; id: string };
export interface AutomaticEligibility {
  automatic: boolean;
  status: 'eligible' | 'waiting' | 'handed_off' | 'sent' | 'disabled' | 'excluded' | 'unavailable';
  reason: string;
  account_id: string | null;
}

export function automaticOutreachHistoryReason(ctx: AppContext, lead: Lead): string | null {
  const cutoff = ctx.automaticMessaging?.cutover_at;
  const signal = lead.primary_signal_id ? ctx.db.table('lead_signals').get(lead.primary_signal_id) : null;
  if (!cutoff || !signal || signal.signal_at <= cutoff || signal.created_at <= cutoff) return '启用前的历史线索不自动触达';
  if (ctx.db.get(`SELECT id FROM audit_events WHERE action='conversation.message_received' AND json_extract(details,'$.signal_id')=? AND (json_extract(details,'$.history_baseline')=1 OR json_extract(details,'$.history_after')<=?) LIMIT 1`, signal.id, cutoff)) return '首次读取的历史来信不自动触达';
  return null;
}

/** Persist and bind the configured epoch. A restart cannot silently move it or replay a backlog. */
export function initializeAutomaticMessaging(ctx: AppContext): void {
  if (!ctx.automaticMessaging?.enabled) return;
  const at = ctx.automaticMessaging.cutover_at;
  if (!at || !Number.isFinite(Date.parse(at)) || Date.parse(at) > ctx.clock.now().getTime()) throw new PolicyError('automatic_cutover_required', '自动跟进需要有效且不晚于当前时间的固定启用时间');
  const previous = ctx.db.get<{ details: string }>("SELECT details FROM audit_events WHERE action='automatic.activated' AND entity_id='automatic_messages' ORDER BY rowid LIMIT 1");
  if (previous) {
    if (JSON.parse(previous.details).cutover_at !== at) throw new PolicyError('automatic_cutover_changed', '自动跟进启用时间与已保存记录不一致');
    return;
  }
  ctx.audit.event({ actor: AUTOMATIC_ACTOR, action: 'automatic.activated', entity_type: 'runtime', entity_id: 'automatic_messages', details: { cutover_at: at } });
}

/** Shared account budget covers both initial outreach and conversation replies. Read only. */
export function automaticRateReason(ctx: AppContext, accountId: string): string | null {
  const policy = effectiveOutreachPolicy(ctx, accountId);
  const day = startOfLocalDay(ctx.clock.now(), policy.timezone);
  const times = ctx.db.all<{ at: string }>(`SELECT sent_at AS at FROM outreach WHERE account_id=? AND status IN ('SENT','SENT_MANUALLY') AND sent_at IS NOT NULL
    UNION ALL SELECT COALESCE((SELECT MAX(e.created_at) FROM audit_events e WHERE e.entity_id=m.id AND e.action IN ('reply.sent','reply.sent_manually')),m.created_at) AS at FROM conversation_messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.account_id=? AND m.direction='outbound' AND m.status IN ('sent','sent_manually')`, accountId, accountId).map(x => x.at).sort().reverse();
  const today = times.filter(at => at >= day.toISOString() && at < addDays(day, 1).toISOString()).length;
  if (today >= policy.daily_limit) return `今日私信已达到上限${policy.daily_limit}条`;
  // Delivery audit time is authoritative for reply spacing (the draft may have waited before delivery).
  const latest = ctx.db.get<{ created_at: string }>(`SELECT created_at FROM audit_events WHERE action IN ('reply.sent','reply.sent_manually') AND entity_id IN
    (SELECT m.id FROM conversation_messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.account_id=?) ORDER BY created_at DESC,rowid DESC LIMIT 1`, accountId)?.created_at;
  const last = [times[0], latest].filter((x): x is string => Boolean(x)).sort().at(-1);
  if (last && ctx.clock.now().getTime() - Date.parse(last) < policy.min_interval_minutes * 60_000) return `私信需间隔${policy.min_interval_minutes}分钟`;
  return null;
}

/** Read-only projection; this never authorizes, edits, sends, or clears a handoff. */
export function automaticMessageEligibility(ctx: AppContext, item: AutomaticMessage): AutomaticEligibility {
  const row = item.kind === 'outreach' ? ctx.db.table('outreach').get(item.id) : ctx.db.table('conversation_messages').get(item.id);
  const conv = item.kind === 'reply' && row && 'conversation_id' in row ? ctx.db.table('conversations').get(row.conversation_id) : null;
  const accountId = row && 'account_id' in row ? row.account_id : conv?.account_id ?? null;
  const result = (status: AutomaticEligibility['status'], reason: string, automatic = true): AutomaticEligibility => ({ automatic, status, reason, account_id: accountId });
  if (!ctx.automaticMessaging?.enabled) return result('disabled', '自动跟进未启用', false);
  const cutoff = ctx.automaticMessaging.cutover_at;
  if (!cutoff || !row || !accountId) return result('excluded', '没有有效启用时间或消息', false);
  if (['SENT','SENT_MANUALLY','sent','sent_manually'].includes(row.status)) return result('sent', '已有确认送达记录');
  if (row.created_at <= cutoff) return result('excluded', '启用前的历史草稿保留人工处理', false);
  const account = ctx.db.table('xhs_accounts').get(accountId);
  if (!account || ctx.workerScope || !hasSalesAuthorization(ctx, account.id)) return result('handed_off', '账号缺少销售职责或不允许自动发送');
  const leadId = 'lead_id' in row ? row.lead_id : conv?.lead_id;
  const lead = leadId ? ctx.db.table('leads').get(leadId) : null;
  if (!lead || lead.dealer_id !== account.dealer_id || getActiveAssignment(ctx, lead.id)?.account_id !== accountId) return result('handed_off', '仅负责账号可以自动跟进');
  if (lead.suppressed || isSuppressed(ctx, lead.platform_user_id, lead.platform) || ['LOST','WON'].includes(lead.stage)) return result('handed_off', '客户已勿扰或线索已关闭');
  const policy = effectiveOutreachPolicy(ctx, accountId);
  if (ctx.db.table('dealers').require(account.dealer_id).settings.outreach_approval_policy === 'DISABLED') return result('handed_off', '门店私信策略为 DISABLED，禁止自动发送');
  if (policy.policy === 'DISABLED') return result('handed_off', '该账号私信策略为 DISABLED，禁止发送');
  const health = isAccountOperable(ctx, accountId);
  if (!health.ok) return result('waiting', health.reason);
  try { requireAccountSendIdle(ctx, accountId); } catch { return result('waiting', '账号正在发送，等待确认结果'); }
  const unknown = ctx.db.get(`SELECT id FROM outreach WHERE account_id=? AND blocked_reason LIKE ? LIMIT 1`, accountId, `%${DM_SEND_UNKNOWN_MARK}%`)
    || ctx.db.get(`SELECT e.id FROM audit_events e JOIN conversation_messages m ON m.id=e.entity_id JOIN conversations c ON c.id=m.conversation_id WHERE c.account_id=? AND e.action='reply.send_failed' AND json_extract(e.details,'$.status')='REQUIRES_REVIEW' AND e.rowid=(SELECT MAX(x.rowid) FROM audit_events x WHERE x.entity_id=m.id AND x.action IN ('reply.send_started','reply.send_failed','reply.sent','reply.sent_manually')) LIMIT 1`, accountId);
  if (unknown) return result('handed_off', '发送结果待核实，自动跟进已暂停');
  if (item.kind === 'outreach' && 'message' in row) {
    if (!['DRAFT','READY_FOR_REVIEW','APPROVED'].includes(row.status)) return result('handed_off', '私信当前不能发送');
    const historyReason = automaticOutreachHistoryReason(ctx, lead);
    if (historyReason) return result('excluded', historyReason, false);
    if (row.engine === 'human') return result('handed_off', '人工修改的私信保留人工处理');
    const failed = runSendGuards(ctx, { lead, account_id: accountId, message: row.message, fact_refs: row.fact_refs, kind: row.kind, capability: 'AVAILABLE', automatic_authorized: true, outreach_id: row.id }).find(g => !g.passed);
    if (failed) return result(failed.blocking ? 'handed_off' : 'waiting', failed.detail);
    if (row.blocked_reason === DM_SEND_IN_PROGRESS_MARK) return result('waiting', '正在发送');
  } else if (item.kind === 'reply' && 'conversation_id' in row && conv) {
    if (row.status !== 'draft' || row.direction !== 'outbound' || row.engine === 'human' || conv.status === 'closed') return result('handed_off', '回复当前不能自动发送');
    const source = row.grounding?.source_message_id ? ctx.db.table('conversation_messages').get(row.grounding.source_message_id) : null;
    if (!source || source.created_at <= cutoff) return result('excluded', '启用前的历史来信不触发自动回复', false);
    if (ctx.db.get(`SELECT id FROM audit_events WHERE action='conversation.message_received' AND entity_id=? AND (json_extract(details,'$.history_baseline')=1 OR json_extract(details,'$.history_after')<=?) LIMIT 1`, source.id, cutoff)) return result('excluded', '首次读取的历史来信不触发自动回复', false);
    const evidence = replyDeliveryEvidence(ctx, row.id);
    if (evidence?.action === 'reply.send_failed' && evidence.details.retryable !== true) return result('handed_off', '发送失败需要人工处理');
    const memory = getConversationMemory(ctx, conv.id);
    if (memory.handoff.status === 'open' && ((memory.handoff.reasons?.length ?? 0) > 0 || memory.questions.some(q => !['answered','ready','clarify','deferred'].includes(q.status)))) return result('handed_off', memory.handoff.summary || '需要人工核实');
    try { requireFreshReply(ctx, row, lead.dealer_id); } catch (error) { return result('handed_off', error instanceof Error ? error.message : '回复已过期'); }
    const check = checkReply(ctx, lead.dealer_id, row.content, row.fact_refs);
    if (!check.passed) return result('handed_off', check.issues.join('；'));
  }
  const inboxHold = inboxPeerHoldReason(ctx, accountId, lead.platform_user_id);
  if (inboxHold) return result('waiting', inboxHold);
  const rate = automaticRateReason(ctx, accountId);
  if (rate) return result('waiting', rate);
  if (item.kind === 'outreach' && 'capability_status' in row && row.capability_status !== 'AVAILABLE') return result('unavailable', '发送能力暂不可用，稍后自动重试');
  const lastDelivery = ctx.db.get<{ action: string; details: string }>(`SELECT action,details FROM audit_events WHERE entity_id=? AND action IN ('reply.send_unavailable','reply.send_started','reply.send_failed','reply.sent','reply.sent_manually') ORDER BY rowid DESC LIMIT 1`, item.id);
  if (lastDelivery?.action === 'reply.send_unavailable') return result('unavailable', '发送能力暂不可用，稍后自动重试');
  return result('eligible', '自动跟进中');
}

export function requireAutomaticMessage(ctx: AppContext, item: AutomaticMessage): void {
  initializeAutomaticMessaging(ctx);
  const state = automaticMessageEligibility(ctx, item);
  if (!['eligible', 'unavailable'].includes(state.status)) throw new PolicyError('automatic_message_ineligible', state.reason);
}

/** One bounded snapshot, sequential submissions, durable reservations provide overlap/restart exclusion. */
export async function dispatchAutomaticMessages(ctx: AppContext, accountId: string, limit = 10, checkedPeers?: string[]): Promise<Array<AutomaticMessage & AutomaticEligibility>> {
  if (!ctx.automaticMessaging?.enabled || ctx.workerScope) return [];
  if (checkedPeers?.length === 0) return [];
  initializeAutomaticMessaging(ctx);
  const bound = Math.max(1, Math.min(25, Math.floor(limit) || 10));
  const scanLimit = 250;
  type ScanCursor = { created_at: string; kind: 'outreach' | 'reply'; id: string };
  const checkpoint = checkedPeers ? undefined : ctx.db.get<{ details: string }>("SELECT details FROM audit_events WHERE action='automatic.scan_checkpoint' AND entity_type='xhs_account' AND entity_id=? ORDER BY rowid DESC LIMIT 1", accountId);
  const cursor = checkpoint ? (JSON.parse(checkpoint.details) as { cursor: ScanCursor | null }).cursor : null;
  const rows = ctx.db.all<ScanCursor>(`WITH candidates AS (SELECT o.id,'outreach' AS kind,o.created_at,l.platform_user_id FROM outreach o JOIN leads l ON l.id=o.lead_id WHERE o.account_id=? AND o.status IN ('DRAFT','READY_FOR_REVIEW','APPROVED') AND o.created_at>?
    UNION ALL SELECT m.id,'reply' AS kind,m.created_at,l.platform_user_id FROM conversation_messages m JOIN conversations c ON c.id=m.conversation_id JOIN leads l ON l.id=c.lead_id WHERE c.account_id=? AND m.direction='outbound' AND m.status='draft' AND m.created_at>?
    AND json_extract(m.grounding,'$.source_message_id')=json_extract(c.memory,'$.latest_message_id')
    AND json_extract(m.grounding,'$.memory_version')=json_extract(c.memory,'$.version')
    ) SELECT id,kind,created_at FROM candidates WHERE (? IS NULL OR (created_at,kind,id)>(?,?,?))
    AND (? IS NULL OR platform_user_id IN (SELECT value FROM json_each(?)))
    ORDER BY created_at,kind,id LIMIT ?`, accountId, ctx.automaticMessaging.cutover_at!, accountId, ctx.automaticMessaging.cutover_at!, cursor?.id ?? null, cursor?.created_at ?? '', cursor?.kind ?? '', cursor?.id ?? '', checkedPeers ? 1 : null, checkedPeers ? JSON.stringify(checkedPeers) : null, scanLimit);
  // Ineligible rows do not consume delivery slots within this page.
  const inspected = rows.map(item => ({ item, state: automaticMessageEligibility(ctx, item) }));
  const eligible = inspected.filter(({ state }) => ['eligible', 'unavailable'].includes(state.status));
  const ready = eligible.slice(0, bound);
  // Keep unselected eligible work next in line; otherwise advance even across a completely held page.
  // Progress is durable before side effects, and wraps at the snapshot end rather than the fixed prefix.
  const nextCursor = eligible.length > bound ? ready.at(-1)!.item : rows.length === scanLimit ? rows.at(-1)! : null;
  if (!checkedPeers && (rows.length || cursor)) ctx.audit.event({ actor: AUTOMATIC_ACTOR, action: 'automatic.scan_checkpoint', entity_type: 'xhs_account', entity_id: accountId,
    details: { cutover_at: ctx.automaticMessaging.cutover_at, cursor: nextCursor } });
  const results: Array<AutomaticMessage & AutomaticEligibility> = inspected.filter(({ state }) => !['eligible', 'unavailable'].includes(state.status)).slice(0, bound).map(({ item, state }) => ({ ...item, ...state }));
  for (const { item } of ready) {
    let state = automaticMessageEligibility(ctx, item);
    if (['eligible', 'unavailable'].includes(state.status)) {
      try {
        if (item.kind === 'reply') await sendAutomaticReply(ctx, item.id);
        else await sendAutomaticOutreach(ctx, item.id);
        state = automaticMessageEligibility(ctx, item);
        const unavailable = ctx.db.get<{ details: string }>("SELECT details FROM audit_events WHERE entity_id=? AND action IN ('reply.send_unavailable','outreach.awaiting_manual_send') ORDER BY rowid DESC LIMIT 1", item.id);
        if (state.status === 'eligible' && unavailable) state = { ...state, status: 'unavailable', reason: '发送能力暂不可用，稍后自动重试' };
      } catch (error) {
        const current = automaticMessageEligibility(ctx, item);
        state = { ...current, status: ['eligible', 'unavailable'].includes(current.status) ? 'waiting' : current.status, reason: error instanceof Error ? error.message : '自动跟进暂不可用' };
      }
      ctx.audit.event({ actor: AUTOMATIC_ACTOR, action: 'automatic.dispatch_result', entity_type: item.kind === 'reply' ? 'conversation_message' : 'outreach', entity_id: item.id, details: { ...state, cutover_at: ctx.automaticMessaging.cutover_at } });
    }
    results.push({ ...item, ...state });
  }
  return results;
}
