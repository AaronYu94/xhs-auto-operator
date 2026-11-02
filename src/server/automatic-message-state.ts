import type { AppContext } from '../app/context.ts';
import { automaticMessageEligibility, type AutomaticMessage } from '../skills/sales/automatic-messages.ts';
import { DM_SEND_IN_PROGRESS_MARK, DM_SEND_UNKNOWN_MARK } from '../providers/xhs/dm-send.ts';
import { humanProblem, scrubInternals } from './humanize.ts';

export interface AutomaticMessageView {
  bucket: 'following' | 'historical' | 'needs_human' | 'sent';
  title: string;
  description: string;
  submitting?: boolean;
  reconcile?: boolean;
}

/** Presentation only: a pending message is never evidence of delivery or captured contact. */
export function automaticMessageView(ctx: AppContext, item: AutomaticMessage): AutomaticMessageView | null {
  if (!ctx.automaticMessaging?.enabled) return null;
  const row = item.kind === 'outreach' ? ctx.db.table('outreach').get(item.id) : ctx.db.table('conversation_messages').get(item.id);
  if (row && ['SENT', 'SENT_MANUALLY', 'sent', 'sent_manually'].includes(row.status)) {
    return { bucket: 'sent', title: '已发送', description: '已有确认发送记录。' };
  }
  if (row?.status === 'CANCELLED') return {bucket:'historical',title:'已取消 · 未发送',description:'此消息已取消，不会自动发送。'};
  const attempt = item.kind === 'reply' ? ctx.db.get<{ action: string; details: string }>(
    `SELECT action,details FROM audit_events WHERE entity_id=? AND entity_type='conversation_message'
     AND action IN ('reply.send_started','reply.send_failed','reply.sent','reply.sent_manually') ORDER BY created_at DESC,rowid DESC LIMIT 1`, item.id) : null;
  let details: Record<string, unknown> = {};
  try { const parsed: unknown = JSON.parse(attempt?.details ?? '{}'); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) details = parsed as Record<string, unknown>; } catch { /* Malformed attempts remain unknown. */ }
  const submitting = row && 'blocked_reason' in row ? row.blocked_reason === DM_SEND_IN_PROGRESS_MARK : attempt?.action === 'reply.send_started';
  const unknown = row && 'blocked_reason' in row ? row.blocked_reason?.includes(DM_SEND_UNKNOWN_MARK) : attempt?.action === 'reply.send_failed' && (details.retryable !== true || details.status === 'REQUIRES_REVIEW');
  if (submitting) return { bucket: 'following', title: '正在发送 · 等待结果', description: '正在提交，请等待结果。不要另发或登记，避免重复联系。', submitting: true };
  if (unknown) return { bucket: 'needs_human', title: '发送结果待核实', description: '自动发送已暂停。先在小红书核对是否发出；确认已发出后再登记，避免重复发送。', reconcile: true };
  const state = automaticMessageEligibility(ctx, item);
  if (state.status === 'excluded' || state.status === 'disabled') return { bucket: 'historical', title: '历史未发送 · 不会自动补发', description: '此记录不在自动跟进范围内，保留原文供查阅。新的客户来信会按当前规则处理。' };
  if (item.kind === 'reply' && row && 'grounding' in row && row.grounding) {
    const conversation = 'conversation_id' in row ? ctx.db.table('conversations').get(row.conversation_id) : null;
    if (conversation?.memory && (row.grounding.source_message_id !== conversation.memory.latest_message_id || row.grounding.memory_version !== conversation.memory.version)) return {bucket:'historical',title:'已被新消息替代 · 未发送',description:'此草稿不再用于当前回复，保留原文供查阅，不会自动补发。'};
  }
  if (state.status === 'handed_off') return { bucket: 'needs_human', title: '需要人工跟进', description: scrubInternals(humanProblem(state.reason.replace(/\bDISABLED\b/g, '停用'))) || '请查看客户需求与负责账号，核实后继续跟进。' };
  if (state.status === 'unavailable') return { bucket: 'following', title: '等待发送能力 · 未提交', description: '当前无法通过系统发送，消息尚未提交。系统会定期复检；请查看负责账号的连接与登录状态。' };
  if (state.status === 'waiting') return { bucket: 'following', title: '自动跟进等待中 · 未发送', description: scrubInternals(humanProblem(state.reason.replace(/\bDISABLED\b/g, '停用'))) || '等待账号恢复或发送间隔，系统会继续检查。' };
  return { bucket: 'following', title: '自动跟进中 · 待发送', description: '由负责账号按门店规则自动处理，确认发出后才进入对话记录。' };
}
