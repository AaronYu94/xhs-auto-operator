import type { AppContext } from '../../app/context.ts';
import type { XhsStrangerFolderStatus } from '../../providers/xhs/types.ts';
import { inboxPollHealth, inboxPollHoldReason, inboxSessionIssuePredates } from '../../skills/sales/conversation/inbox-health.ts';
import { esc, fmtTime } from '../render.ts';
import { isRecentCheck } from './connection-state.ts';

const folderStatusCopy: Record<XhsStrangerFolderStatus, string> = {
  partial: '上次打开了陌生人文件夹，并查看了部分列表。',
  empty: '陌生人文件夹当时显示为空，完整范围尚未核查。',
  unavailable: '上次未能检查陌生人文件夹。',
  unverified: '完整列表及陌生人文件夹仍未核查。',
};

/** Read evidence for an account or a single customer. Never show provider error text or peer IDs. */
export function inboxReadStatus(ctx: AppContext, accountId: string, tz: string, peerId?: string, configured = false): string {
  if (ctx.xhs.mode !== 'live') return '';
  const health = inboxPollHealth(ctx, accountId);
  if (!health && !configured) return '';
  const read = peerId
    ? ctx.db.get<{ last_success_at: string | null; needs_complete_read: number }>(
      'SELECT last_success_at,needs_complete_read FROM inbox_peer_health WHERE account_id=? AND peer_id=?', accountId, peerId,
    )
    : ctx.db.get<{ last_success_at: string | null; customers: number }>(
      'SELECT MAX(last_success_at) AS last_success_at, COUNT(last_success_at) AS customers FROM inbox_peer_health WHERE account_id=?', accountId,
    );
  const now = ctx.clock.now().getTime();
  const last = read?.last_success_at;
  const lastAt = last ? Date.parse(last) : NaN;
  const lastRead = Number.isFinite(lastAt) && lastAt <= now
    ? '最近成功读取：' + fmtTime(last, tz)
    : peerId ? '该客户尚无成功读取记录' : '尚无成功读取记录';
  let scope = '仅显示该客户的读取记录';
  if (!peerId) {
    const latest = ctx.db.get<{ discovery: string | null; folder: XhsStrangerFolderStatus | null }>(
      `SELECT json_extract(details,'$.discovery') AS discovery, json_extract(details,'$.stranger_folder') AS folder
      FROM audit_events WHERE action='inbox.polled' AND entity_id=? ORDER BY rowid DESC LIMIT 1`, accountId);
    if (latest?.discovery === 'partial_conversation_list') {
      scope = '上次记录覆盖部分会话列表。' + (folderStatusCopy[latest.folder ?? 'unverified'] ?? folderStatusCopy.unverified);
    } else if (latest?.discovery === 'known_peers_only') {
      scope = '上次记录仅覆盖已知客户。当前读取范围待重新验证。';
    } else {
      scope = configured
        ? '登录后，下次读取时会检查会话列表并尝试发现新客户，也会尝试打开陌生人文件夹。实际读取范围尚未验证。'
        : '当前未配置私信读取。历史读取范围尚未验证。';
    }
    if (read && 'customers' in read && read.customers) scope += '已有 ' + read.customers + ' 位客户成功读取过。';
  }
  const humanAction = health?.reason === 'requires_auth' || health?.reason === 'challenge';
  const next = health?.next_attempt_at ? Date.parse(health.next_attempt_at) : NaN;
  const retry = !humanAction && Number.isFinite(next) ? (next > now ? '最早可重试：' + fmtTime(health?.next_attempt_at, tz) : '已可重试，等待下一轮') : null;
  const account = humanAction ? ctx.db.table('xhs_accounts').get(accountId) : undefined;
  const historicalLoginHold = account?.auth_state === 'unknown' && isRecentCheck(account.auth_checked_at, now)
    && inboxSessionIssuePredates(health, account.auth_checked_at);
  const hold = historicalLoginHold
    ? (health?.reason === 'challenge' ? '上次读取遇到安全验证' : '上次读取需要登录') + '；本次连接未能确认，系统会再次检查。'
    : inboxPollHoldReason(health) ?? (peerId && read && 'needs_complete_read' in read && read.needs_complete_read ? '该客户的私信等待再次读取' : null);
  return [scope, lastRead, hold, retry].filter(Boolean).map(line => '<p class="tiny muted">' + esc(line) + '</p>').join('');
}
