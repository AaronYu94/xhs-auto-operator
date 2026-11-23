import type { AppContext } from '../../app/context.ts';
import { PolicyError } from '../../core/errors.ts';
import { hasAccountDuty } from '../../operator/account-duties.ts';
import { DM_SEND_IN_PROGRESS_MARK, DM_SEND_UNKNOWN_MARK } from '../../providers/xhs/dm-send.ts';
import { assignLead } from '../acquisition/account-assignment/index.ts';
import { effectiveOutreachPolicy } from '../operations/account-brain/index.ts';
import { isSuppressed, STAGE_INDEX } from '../operations/crm/index.ts';
import { automaticMessageEligibility, automaticOutreachHistoryReason, initializeAutomaticMessaging } from './automatic-messages.ts';
import { prepareFirstTouch } from './outreach/index.ts';

interface StartFollowupResult {
  status: 'started' | 'existing' | 'blocked';
  has_thread: boolean;
  reason: string | null;
}

export async function startFollowup(ctx: AppContext, leadId: string, actor: string, assertAuthorized?: () => void): Promise<StartFollowupResult> {
  const lead = ctx.db.table('leads').require(leadId);
  const conversation = ctx.db.table('conversations').findOne({ lead_id: lead.id });
  const outreachHistory = ctx.db.get(`SELECT 1 FROM outreach WHERE lead_id = ? AND status <> 'CANCELLED' LIMIT 1`, lead.id);
  const hasThread = Boolean(conversation || (!lead.suppressed && outreachHistory));
  const blocked = (reason: string, has_thread = hasThread): StartFollowupResult => ({ status: 'blocked', has_thread, reason });
  if (ctx.workerScope) return blocked('该任务不能启动私信跟进');
  if (lead.suppressed || isSuppressed(ctx, lead.platform_user_id, lead.platform)) return blocked('客户已设为勿扰，不能开始跟进');
  if (['WON', 'LOST'].includes(lead.stage)) return blocked('线索已关闭，不能开始跟进');

  const unresolved = ctx.db.get<{ blocked_reason: string }>(
    'SELECT blocked_reason FROM outreach WHERE lead_id = ? AND blocked_reason LIKE ? LIMIT 1', lead.id, `%${DM_SEND_UNKNOWN_MARK}%`,
  );
  if (unresolved) return blocked(unresolved.blocked_reason === DM_SEND_IN_PROGRESS_MARK ? '正在提交私信，请等待结果' : '发送结果待核实，请先查看对话');
  const sent = ctx.db.table('outreach').findOne({ lead_id: lead.id, status: ['SENT', 'SENT_MANUALLY'] });
  if (conversation || sent) {
    return { status: 'existing', has_thread: true, reason: null };
  }
  if (lead.contact.phone || lead.contact.wechat) return blocked('已有客户联系方式，请使用现有记录跟进');
  if (STAGE_INDEX[lead.stage] >= STAGE_INDEX.CONTACTED) return blocked('线索已有跟进记录，请先核对联系情况');

  if (ctx.automaticMessaging?.enabled) {
    initializeAutomaticMessaging(ctx);
    const history = automaticOutreachHistoryReason(ctx, lead);
    if (history) return blocked(history);
  }
  const dealer = ctx.db.table('dealers').require(lead.dealer_id);
  if (dealer.settings.outreach_approval_policy === 'DISABLED') return blocked('门店已关闭私信发送');
  assertAuthorized?.();
  const result = assignLead(ctx, lead.id, { actor, same_dealer_only: true });
  if (!result.assignment) return blocked(result.reason);
  const account = ctx.db.table('xhs_accounts').get(result.assignment.account_id);
  if (!account || account.dealer_id !== lead.dealer_id) return blocked('请先为客户分配本门店的销售账号');
  if (account.status !== 'active' || account.removed_at) return blocked('负责账号当前未启用，请检查账号设置');
  if (!hasAccountDuty(ctx, account.id, 'sales')) return blocked('负责账号缺少销售跟进职责，请在「执行分工」中检查销售授权');
  const policy = effectiveOutreachPolicy(ctx, account.id);
  if (policy.policy === 'DISABLED') return blocked('负责账号已关闭私信发送');
  if (ctx.automaticMessaging?.enabled && lead.score < policy.auto_send_min_score) return blocked('线索分数未达到自动触达要求');

  try {
    const { outreach, created } = await prepareFirstTouch(ctx, lead.id, actor, assertAuthorized);
    if (outreach.provider_message_id || outreach.sent_at || ['SENT', 'SENT_MANUALLY'].includes(outreach.status)) {
      return { status: 'existing', has_thread: true, reason: null };
    }
    if (['BLOCKED', 'FAILED'].includes(outreach.status)) return blocked(outreach.blocked_reason || '当前私信未能发送', true);
    if (ctx.automaticMessaging?.enabled) {
      const eligibility = automaticMessageEligibility(ctx, { kind: 'outreach', id: outreach.id });
      if (['excluded', 'handed_off', 'disabled'].includes(eligibility.status)) return blocked(eligibility.reason, true);
      return { status: created ? 'started' : 'existing', has_thread: true, reason: eligibility.status === 'sent' ? null : eligibility.reason };
    }
    return { status: created ? 'started' : 'existing', has_thread: true, reason: '私信已准备，待人工审核与发送' };
  } catch (error) {
    if (!(error instanceof PolicyError)) throw error;
    if (error.code === 'outreach_conversation_exists') return { status: 'existing', has_thread: true, reason: null };
    return blocked(error.message);
  }
}

/** Send preparation is a separate, same-store business action based on fresh evidence from this discovery run. */
export async function prepareWorkerDiscoveryFollowup(ctx: AppContext, dealerId: string, workflowRunId: string, assertAuthorized?: () => void) {
  const counts = { started: 0, existing: 0, blocked: 0 };
  if (!ctx.automaticMessaging?.enabled || ctx.workerScope) return counts;
  const leads = ctx.db.all<{ id: string }>(`
    SELECT DISTINCT l.id FROM workflow_signal_hits h
    JOIN lead_signals s ON s.id = h.signal_id
    JOIN leads l ON l.id = s.lead_id AND l.dealer_id = h.dealer_id
    JOIN search_runs r ON r.id = s.search_run_id AND r.workflow_run_id = h.workflow_run_id AND r.dealer_id = h.dealer_id
    WHERE h.dealer_id = ? AND h.workflow_run_id = ? AND h.is_new = 1 AND r.data_mode = ?
      AND l.stage IN ('QUALIFIED', 'ASSIGNED', 'OUTREACH_READY') AND l.suppressed = 0
      AND s.signal_at > ? AND s.created_at > ?
    ORDER BY l.score DESC, l.id`, dealerId, workflowRunId, ctx.xhs.mode === 'simulation' ? 'simulation' : 'live',
    ctx.automaticMessaging.cutover_at, ctx.automaticMessaging.cutover_at);
  for (const { id } of leads) {
    assertAuthorized?.();
    try {
      const result = await startFollowup(ctx, id, 'machine:automatic-messaging', assertAuthorized);
      counts[result.status]++;
    } catch {
      counts.blocked++;
    }
  }
  return counts;
}
