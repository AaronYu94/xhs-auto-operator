import type { AppContext } from '../../app/context.ts';
import { PolicyError } from '../../core/errors.ts';
import { DM_SEND_IN_PROGRESS_MARK } from '../../providers/xhs/dm-send.ts';

/** Called inside the synchronous reservation transaction by both DM paths. */
export function requireAccountSendIdle(ctx: AppContext, accountId: string): void {
  const outreach = ctx.db.table('outreach').findOne({ account_id: accountId, blocked_reason: DM_SEND_IN_PROGRESS_MARK });
  const reply = ctx.db.get(`SELECT e.id FROM audit_events e JOIN conversation_messages m ON m.id=e.entity_id JOIN conversations c ON c.id=m.conversation_id
    WHERE c.account_id=? AND e.action='reply.send_started' AND e.rowid=(SELECT MAX(x.rowid) FROM audit_events x WHERE x.entity_type='conversation_message' AND x.entity_id=m.id AND x.action IN ('reply.send_started','reply.send_failed','reply.sent','reply.sent_manually')) LIMIT 1`, accountId);
  if (outreach || reply) throw new PolicyError('message_send_in_progress', '这个账号正在发送私信，请等待结果后再操作');
}
