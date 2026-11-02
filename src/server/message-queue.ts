import { outreachReviewToken } from '../skills/sales/outreach/index.ts';
import type { Outreach } from '../core/types.ts';
/** Shared, read-only message classification. It never authorizes a send. */
import type { AppContext } from '../app/context.ts';
import type { OutreachStatus } from '../core/types.ts';
import { DM_SEND_UNKNOWN_MARK } from '../providers/xhs/dm-send.ts';
import { replyState } from './pages/reply-state.ts';
import { automaticMessageView, type AutomaticMessageView } from './automatic-message-state.ts';

export type MessageQueueFilter = 'review' | 'ready' | 'sent' | 'failed' | 'needs_human' | 'following' | 'contact' | 'historical' | 'all';
export type MessageQueueBucket = Exclude<MessageQueueFilter, 'all'>;
export const MESSAGE_QUEUE_FILTERS: readonly MessageQueueFilter[] = ['review', 'ready', 'sent', 'failed', 'needs_human', 'following', 'contact', 'historical', 'all'];
export function messageQueueBucket(status: OutreachStatus, outcomeUnknown: boolean): MessageQueueBucket | null {
  if (status === 'CANCELLED') return null;
  if (status === 'SENT' || status === 'SENT_MANUALLY') return 'sent';
  if (outcomeUnknown) return 'needs_human';
  if (status === 'DRAFT' || status === 'READY_FOR_REVIEW') return 'review';
  if (status === 'APPROVED') return 'ready';
  if (status === 'FAILED') return 'failed';
  if (status === 'BLOCKED') return 'needs_human';
  return null;
}
export interface QueuedMessage {
  id: string; kind: 'outreach' | 'reply'; lead_id: string; account_id: string;
  automatic?: AutomaticMessageView;
  snapshot_token?: string; account_name?: string; message?: string; blocked_reason?: string | null; conversation_id: string | null; bucket: MessageQueueBucket; status: string; updated_at: string;
}
/** Pending automatic work, including replies after contact capture. Sent/history-only customers stay in All. */
export function automaticFollowingLeadIds(messages: readonly QueuedMessage[]): Set<string> {
  return new Set(messages.filter(message => message.bucket === 'following').map(message => message.lead_id));
}
export function messageQueue(ctx: AppContext, dealerId: string): QueuedMessage[] {
  const result: QueuedMessage[] = [];
  for (const row of ctx.db.all<Outreach>(
    'SELECT o.* FROM outreach o JOIN leads l ON l.id=o.lead_id WHERE l.dealer_id=? AND l.suppressed=0', dealerId)) {
    const legacy = messageQueueBucket(row.status, Boolean(row.blocked_reason?.includes(DM_SEND_UNKNOWN_MARK)));
    const automatic = legacy ? automaticMessageView(ctx, { kind: 'outreach', id: row.id }) : null;
    const bucket = automatic?.bucket ?? legacy;
    if (bucket) result.push({ ...row, automatic: automatic ?? undefined, account_name: ctx.db.table('xhs_accounts').get(row.account_id)?.nickname ?? '原负责账号', snapshot_token: outreachReviewToken(ctx.db.table('outreach').require(row.id)), kind: 'outreach', conversation_id: null, bucket });
  }
  for (const row of ctx.db.all<{ id: string; lead_id: string; account_id: string; conversation_id: string; status: string; updated_at: string; closed: number }>(
    `SELECT m.id,c.lead_id,c.account_id,m.conversation_id,m.status,m.created_at AS updated_at,c.status='closed' AS closed
     FROM conversation_messages m JOIN conversations c ON c.id=m.conversation_id JOIN leads l ON l.id=c.lead_id
     WHERE l.dealer_id=? AND l.suppressed=0 AND m.direction='outbound' AND m.status IN ('draft','sent','sent_manually')`, dealerId)) {
    if (row.status === 'draft' && row.closed) continue;
    const kind = row.status === 'draft' ? replyState(ctx, row.id).kind : null;
    const bucket = kind === 'draft' ? 'review' : kind === 'manual' ? 'ready' : kind === 'failed' ? 'failed' : kind === 'uncertain' ? 'needs_human' : 'sent';
    const automatic = automaticMessageView(ctx, { kind: 'reply', id: row.id });
    result.push({ ...row, kind: 'reply', bucket: automatic?.bucket ?? bucket, automatic: automatic ?? undefined });
  }
  return result.sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id));
}
