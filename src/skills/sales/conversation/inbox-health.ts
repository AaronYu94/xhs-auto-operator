import type { AppContext } from '../../../app/context.ts';
import type { CapabilityStatus, InboxPollFailure, InboxPollHealth } from '../../../core/types.ts';

const INITIAL_BACKOFF_MS = 60_000;
const MAX_BACKOFF_MS = 15 * 60_000;

export function inboxPollHealth(ctx: AppContext, accountId: string): InboxPollHealth | undefined {
  return ctx.db.get<InboxPollHealth>('SELECT * FROM inbox_poll_health WHERE account_id = ?', accountId);
}

export function inboxPollReason(reason: InboxPollFailure | null): string {
  switch (reason) {
    case 'requires_auth': return '需要重新扫码登录，登录后会继续读取私信';
    case 'challenge': return '需要完成小红书安全验证，请在登录窗口按提示操作';
    case 'ingest_failed': return '部分私信处理失败，系统会重试';
    case 'awaiting_read': return '账号已验证，等待恢复读取私信';
    case 'read_failed': return '暂时无法读取私信，系统会重试';
    case null: return '私信读取正常';
  }
}

export function inboxPollHoldReason(health: InboxPollHealth | undefined): string | null {
  if (health?.reason) return inboxPollReason(health.reason);
  return health?.needs_complete_read ? '等待完整读取私信后继续跟进' : null;
}

/** Commit before reading so a restart cannot dispatch after only some inbound messages committed. */
export function holdInboxUntilCompleteRead(ctx: AppContext, accountId: string): void {
  ctx.db.run(`INSERT INTO inbox_poll_health (account_id,status,consecutive_failures,needs_complete_read)
    VALUES (?,'UNAVAILABLE',0,1) ON CONFLICT(account_id) DO UPDATE SET needs_complete_read = 1`, accountId);
}

export function recordInboxPollFailure(ctx: AppContext, accountId: string, status: Exclude<CapabilityStatus, 'AVAILABLE'>, reason: InboxPollFailure): void {
  ctx.db.tx(() => {
    const failures = (inboxPollHealth(ctx, accountId)?.consecutive_failures ?? 0) + 1;
    const delay = reason === 'requires_auth' || reason === 'challenge'
      ? MAX_BACKOFF_MS : Math.min(MAX_BACKOFF_MS, INITIAL_BACKOFF_MS * 2 ** Math.min(failures - 1, 4));
    const nextAttempt = new Date(ctx.clock.now().getTime() + delay).toISOString();
    ctx.db.run(`INSERT INTO inbox_poll_health (account_id,status,consecutive_failures,next_attempt_at,reason,needs_complete_read)
      VALUES (?,?,?,?,?,1) ON CONFLICT(account_id) DO UPDATE SET status = excluded.status,
      consecutive_failures = excluded.consecutive_failures, next_attempt_at = excluded.next_attempt_at,
      reason = excluded.reason, needs_complete_read = 1`,
    accountId, status, failures, nextAttempt, reason);
  });
}

export function recordInboxPollSuccess(ctx: AppContext, accountId: string): void {
  ctx.db.run(`INSERT INTO inbox_poll_health (account_id,status,consecutive_failures,last_success_at)
    VALUES (?,'AVAILABLE',0,?) ON CONFLICT(account_id) DO UPDATE SET status = 'AVAILABLE', consecutive_failures = 0,
    next_attempt_at = NULL, last_success_at = excluded.last_success_at, reason = NULL, needs_complete_read = 0`, accountId, ctx.clock.iso());
}

/** A verified login makes the next tick due. The prior successful message checkpoint remains authoritative. */
export function resumeInboxAfterLogin(ctx: AppContext, accountId: string): void {
  ctx.db.run(`UPDATE inbox_poll_health SET status = 'UNAVAILABLE', consecutive_failures = 0,
    next_attempt_at = NULL, reason = 'awaiting_read' WHERE account_id = ? AND reason IN ('requires_auth','challenge')`, accountId);
}
