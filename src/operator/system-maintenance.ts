/** Bounded background reads and recovery. This module never sends or publishes. */
import type { AppContext } from '../app/context.ts';
import { syncAccountAuth, loginWindowStatus } from '../skills/operations/account-sessions/index.ts';
import { retryRecoverableWorkerTasks } from './workers.ts';
interface Job { key: string; state: string; attempts: number; next_at: string; detail: string; updated_at: string }
const actor = 'system:maintenance';
export function maintenanceJob(ctx: AppContext, key: string): Job | undefined {
  return ctx.db.get<Job>('SELECT * FROM system_maintenance WHERE key=?', key);
}
function save(ctx: AppContext, key: string, state: string, attempts: number, delay: number, detail: string): void {
  ctx.db.run('INSERT INTO system_maintenance(key,state,attempts,next_at,detail,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET state=excluded.state,attempts=excluded.attempts,next_at=excluded.next_at,detail=excluded.detail,updated_at=excluded.updated_at', key, state, attempts, new Date(ctx.clock.now().getTime() + delay).toISOString(), detail, ctx.clock.iso());
}
function due(ctx: AppContext, key: string): boolean { const job = maintenanceJob(ctx, key); return !job || job.next_at <= ctx.clock.iso(); }
export async function checkNextAccount(ctx: AppContext): Promise<void> {
  if (!ctx.xhs.auth || ctx.xhs.mode !== 'live') return;
  const accounts = ctx.db.table('xhs_accounts').findMany({ status: 'active', removed_at: null })
    .map(account => ({ account, previous: maintenanceJob(ctx, 'auth:' + account.id) }))
    .sort((a, b) => (a.previous?.updated_at ?? '').localeCompare(b.previous?.updated_at ?? '') || a.account.id.localeCompare(b.account.id));
  for (const { account, previous } of accounts) {
    const key = 'auth:' + account.id;
    if (!due(ctx, key)) continue;
    // A newer manual check gets a quiet period. A scheduled retry follows its own backoff.
    if (account.auth_checked_at && (!previous || account.auth_checked_at > previous.updated_at)
      && ctx.clock.now().getTime() - Date.parse(account.auth_checked_at) < 5 * 60_000) continue;
    const login = loginWindowStatus(ctx, account.id);
    if (login && login.state === 'running') continue;
    const attempt = (previous?.attempts ?? 0) + 1;
    save(ctx, key, 'running', attempt, 60_000, '正在自动检查账号连接');
    try {
      const result = await syncAccountAuth(ctx, account.id);
      if (result.account.auth_state === 'authenticated') save(ctx, key, 'succeeded', 0, 10 * 60_000, '账号连接正常');
      else if (result.status === 'REQUIRES_AUTH') save(ctx, key, 'human', 0, 10 * 60_000, '需要本人扫码授权');
      else save(ctx, key, 'retrying', attempt, Math.min(30 * 60_000, 60_000 * 2 ** Math.min(attempt, 5)), '连接暂不可用，系统将自动重试');
    } catch {
      save(ctx, key, 'retrying', attempt, Math.min(30 * 60_000, 60_000 * 2 ** Math.min(attempt, 5)), '连接暂不可用，系统将自动重试');
    }
    return;
  }
}
/** Match only verified own-account notes, exact text and publication time; ambiguity never authorizes reposting. */
export async function reconcileNextPublication(ctx: AppContext): Promise<void> {
  if (!ctx.xhs.auth?.profile || ctx.xhs.mode !== 'live') return;
  const posts = ctx.db.all<{ id: string; account_id: string; title: string; body: string; updated_at: string }>(`SELECT p.id,p.account_id,p.title,p.body,p.updated_at FROM posts p WHERE p.status='READY_TO_PUBLISH' AND EXISTS (SELECT 1 FROM audit_events e WHERE e.id=(SELECT e2.id FROM audit_events e2 WHERE e2.entity_id=p.id AND e2.action IN ('post.ready_to_publish','post.requeued') ORDER BY e2.created_at DESC,e2.id DESC LIMIT 1) AND json_extract(e.details,'$.outcome_unknown')=1) ORDER BY p.updated_at LIMIT 50`);
  for (const post of posts) {
    const key = 'publish:' + post.id;
    const previous = maintenanceJob(ctx, key);
    if (!due(ctx, key) || previous?.state === 'human' || previous?.state === 'succeeded') continue;
    const account = ctx.db.table('xhs_accounts').get(post.account_id);
    if (!account || account.removed_at || account.status !== 'active' || !account.platform_user_id || account.auth_state !== 'authenticated') continue;
    const attempt = (previous?.attempts ?? 0) + 1;
    save(ctx, key, 'running', attempt, 60_000, '正在核对发布结果，不会重复发布');
    try {
      const profile = await ctx.xhs.auth.profile(account.id);
      if (!profile.ok || !profile.data.logged_in || profile.data.platform_user_id !== account.platform_user_id || !profile.data.profile) throw new Error('identity unavailable');
      const matches: { id: string; at: string }[] = [];
      for (const note of profile.data.profile.notes.filter(n => n.title.trim() === post.title.trim()).slice(0, 5)) {
        const detail = await ctx.xhs.getNote({ platform_post_id: note.platform_note_id, xsec_token: note.xsec_token }, account.id);
        if (!detail.ok) throw new Error('note unavailable');
        const found = detail.data;
        if (found.author.platform_user_id !== account.platform_user_id || found.title.trim() !== post.title.trim() || found.content.trim() !== post.body.trim() || !found.published_at) continue;
        const at = Date.parse(found.published_at);
        if (!Number.isFinite(at) || at < Date.parse(post.updated_at) - 10 * 60_000 || at > ctx.clock.now().getTime()) continue;
        if (ctx.db.table('posts').findOne({ platform_note_id: note.platform_note_id })) continue;
        matches.push({ id: note.platform_note_id, at: found.published_at });
      }
      if (matches.length === 1) {
        ctx.db.tx(() => {
          const current = ctx.db.table('posts').require(post.id);
          const owner = ctx.db.table('xhs_accounts').require(account.id);
          if (current.status !== 'READY_TO_PUBLISH' || current.updated_at !== post.updated_at || owner.removed_at || owner.platform_user_id !== account.platform_user_id) throw new Error('record changed');
          ctx.db.table('posts').update(post.id, { status: 'PUBLISHED', platform_note_id: matches[0]!.id, published_at: matches[0]!.at });
          ctx.audit.event({ actor, action: 'post.publication_verified', entity_type: 'post', entity_id: post.id, details: { platform_note_id: matches[0]!.id, evidence: 'verified own identity, exact title/body, publication time' } });
          save(ctx, key, 'succeeded', attempt, 0, '已核实发布成功');
        });
      } else save(ctx, key, attempt >= 3 ? 'human' : 'retrying', attempt, attempt * 60_000, attempt >= 3 ? '自动核对后仍无法确定，请确认是否已发布；系统不会重复发布' : '正在等待平台发布记录');
    } catch {
      save(ctx, key, 'retrying', previous?.attempts ?? 0, Math.min(30 * 60_000, attempt * 60_000), '平台暂不可读，系统将继续核实，不会重复发布');
    }
    return;
  }
}
const runs = new WeakMap<AppContext, Promise<void>>();
export function runMaintenance(ctx: AppContext): Promise<void> {
  const prior = runs.get(ctx); if (prior) return prior;
  const run = (async () => { await checkNextAccount(ctx); await reconcileNextPublication(ctx); retryRecoverableWorkerTasks(ctx); })().finally(() => runs.delete(ctx));
  runs.set(ctx, run); return run;
}
export function startSystemMaintenance(ctx: AppContext): () => Promise<void> {
  const tick = () => { void runMaintenance(ctx).catch(error => ctx.log.warn('maintenance.failed', { message: String(error) })); };
  const timer = setInterval(tick, 30_000); timer.unref(); tick();
  return async () => { clearInterval(timer); await runs.get(ctx); };
}
