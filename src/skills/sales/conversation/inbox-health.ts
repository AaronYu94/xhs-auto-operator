import type { XhsInboxCoverage } from '../../../providers/xhs/types.ts';
import type { AppContext } from '../../../app/context.ts';
import type { CapabilityStatus, InboxPollFailure, InboxPollHealth } from '../../../core/types.ts';

const INITIAL_BACKOFF_MS = 60_000;
const MAX_BACKOFF_MS = 15 * 60_000;

export function inboxPollHealth(ctx: AppContext, accountId: string): InboxPollHealth | undefined {
  return ctx.db.get<InboxPollHealth>('SELECT account_id,status,consecutive_failures,next_attempt_at,last_success_at,reason,needs_complete_read FROM inbox_poll_health WHERE account_id = ?', accountId);
}

export function inboxPollReason(reason: InboxPollFailure | null): string {
  switch (reason) {
    case 'requires_auth': return '需要重新扫码登录，登录后会继续读取私信';
    case 'challenge': return '需要完成小红书安全验证，请在登录窗口按提示操作';
    case 'ingest_failed': return '部分私信处理失败，系统会重试';
    case 'awaiting_read': return '账号已验证，等待恢复读取私信';
    case 'read_failed': return '暂时无法读取私信，系统会重试';
    case null: return '等待下一次读取';
  }
}

export function inboxPollHoldReason(health: InboxPollHealth | undefined): string | null {
  if (health?.reason) return inboxPollReason(health.reason);
  return health?.needs_complete_read ? '等待读取相关客户私信后继续跟进' : null;
}

/** Session holds always have the fixed account backoff, so their check time is the retry time minus that delay. */
export function inboxSessionIssuePredates(health: InboxPollHealth | undefined, checkedAt: string | null | undefined): boolean {
  if (!checkedAt || !health?.next_attempt_at || (health.reason !== 'requires_auth' && health.reason !== 'challenge')) return false;
  return Date.parse(checkedAt) > Date.parse(health.next_attempt_at) - MAX_BACKOFF_MS;
}

/** Commit before reading so a restart cannot dispatch after only some inbound messages committed. */
export function holdInboxUntilCompleteRead(ctx: AppContext, accountId: string): void {
  ctx.db.tx(() => {
    // A prior in-flight hold can contain partially committed inbound. Its peers
    // cannot inherit old freshness after a restart merely because another peer fails.
    if (inboxPollHealth(ctx, accountId)?.needs_complete_read) invalidateInboxPeers(ctx, accountId);
    ctx.db.run(`INSERT INTO inbox_poll_health (account_id,status,consecutive_failures,needs_complete_read)
      VALUES (?,'UNAVAILABLE',0,1) ON CONFLICT(account_id) DO UPDATE SET needs_complete_read = 1`, accountId);
  });
}

export function recordInboxPollFailure(ctx: AppContext, accountId: string, status: Exclude<CapabilityStatus, 'AVAILABLE'>, reason: InboxPollFailure, peerLocal = false): void {
  ctx.db.tx(() => {
    const failures = (inboxPollHealth(ctx, accountId)?.consecutive_failures ?? 0) + 1;
    const delay = peerLocal ? INITIAL_BACKOFF_MS : reason === 'requires_auth' || reason === 'challenge'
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
export function resumeInboxAfterLogin(ctx: AppContext, accountId: string): boolean {
  return Number(ctx.db.run(`UPDATE inbox_poll_health SET status = 'UNAVAILABLE', consecutive_failures = 0,
    next_attempt_at = NULL, reason = 'awaiting_read' WHERE account_id = ? AND reason IN ('requires_auth','challenge')`, accountId).changes) > 0;
}

/** Scoped readers must prove each recipient independently; five minutes is the maximum send freshness. */
export function inboxPeerHoldReason(ctx: AppContext, accountId: string, peerId: string): string | null {
  const health = inboxPollHealth(ctx, accountId);
  const scoped = ctx.db.get<{ peer_scoped: number }>('SELECT peer_scoped FROM inbox_poll_health WHERE account_id=?', accountId)?.peer_scoped;
  if (!scoped && ctx.xhs.mode !== 'live') return inboxPollHoldReason(health);
  if (health?.needs_complete_read || health?.reason === 'requires_auth' || health?.reason === 'challenge') return inboxPollHoldReason(health);
  const peer = ctx.db.get<{ last_success_at: string | null; needs_complete_read: number }>('SELECT * FROM inbox_peer_health WHERE account_id=? AND peer_id=?', accountId, peerId);
  if (!peer || peer.needs_complete_read || !peer.last_success_at || ctx.clock.now().getTime() - Date.parse(peer.last_success_at) > 300_000) return '等待完整读取该客户的私信后继续跟进';
  return null;
}

export function recordInboxCoverage(ctx: AppContext, accountId: string, coverage: XhsInboxCoverage, failedIngestion: Set<string> = new Set()): void {
  ctx.db.run('UPDATE inbox_poll_health SET peer_scoped=1, needs_complete_read=0 WHERE account_id=?', accountId);
  const checked = new Set(coverage.checked_peer_ids);
  const failed = new Set([...coverage.failed_peer_ids, ...failedIngestion]);
  // Receive time is bounded by the helper's actual completion time, never refreshed by cached replay.
  for (const peer of coverage.requested_peer_ids) {
    ctx.db.run('INSERT OR IGNORE INTO inbox_peer_health(account_id,peer_id) VALUES (?,?)', accountId, peer);
    if (failed.has(peer)) ctx.db.run('UPDATE inbox_peer_health SET needs_complete_read=1 WHERE account_id=? AND peer_id=?', accountId, peer);
    else if (checked.has(peer)) {
      const at = new Date(Math.min(Date.parse(coverage.peer_checked_at?.[peer] ?? coverage.checked_at), ctx.clock.now().getTime())).toISOString();
      ctx.db.run('UPDATE inbox_peer_health SET needs_complete_read=0,last_success_at=? WHERE account_id=? AND peer_id=?', at, accountId, peer);
    }
  }
}

export function invalidateInboxPeers(ctx: AppContext, accountId: string): void {
  ctx.db.run('UPDATE inbox_peer_health SET needs_complete_read=1 WHERE account_id=?', accountId);
}
