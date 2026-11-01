import { queueAccountNotes } from './account-profile-sync.ts';
/** Provisional sessions are not managed accounts. Only an explicit, verified confirmation creates an account. */
import type { AppContext } from '../app/context.ts';
import type { XhsOwnProfile } from '../core/types.ts';
import { newId } from '../core/ids.ts';
import { NotFoundError, PolicyError, ValidationError } from '../core/errors.ts';
import { addAccount } from './onboarding.ts';
import { parseDuties, syncLegacyDutyWorker } from './account-duties.ts';
import { normalizeEndpointUrl, portOfUrl } from '../providers/xhs/mcp-provider.ts';

export interface AccountOnboarding {
  id: string; dealer_id: string; actor: string; platform_account_id: string; endpoint: string | null;
  state: 'preparing' | 'scanning' | 'verified' | 'failed' | 'cancelled' | 'cleaning' | 'completed';
  expires_at: string; created_at: string; profile: string | null; platform_user_id: string | null;
  source_account_id: string | null; result_account_id: string | null; detail: string;
}
const TTL = 15 * 60_000;
const inFlight = new Map<string, Promise<unknown>>();
const verificationErrors = new Map<string, unknown>();
const cleaning = new Set<string>();

function attempt(ctx: AppContext, id: string, actor: string): AccountOnboarding {
  const row = ctx.db.get<AccountOnboarding>('SELECT * FROM account_onboarding WHERE id = ? AND actor = ?', id, actor);
  if (!row) throw new NotFoundError('account_onboarding', id);
  return row;
}
function update(ctx: AppContext, id: string, state: AccountOnboarding['state'], detail = '') {
  ctx.db.run('UPDATE account_onboarding SET state = ?, detail = ? WHERE id = ?', state, detail, id);
}
function active(ctx: AppContext, row: AccountOnboarding) {
  if (row.state === 'cancelled' || row.state === 'cleaning' || row.state === 'failed' || Date.parse(row.expires_at) <= ctx.clock.now().getTime()) {
    verificationErrors.delete(row.id);
    throw new PolicyError(row.detail === '已被新的扫码替换' ? 'onboarding_replaced' : 'onboarding_expired', row.detail === '已被新的扫码替换' ? '已切换到新的二维码，请使用最新打开的登录窗口。' : '本次登录已结束，正在准备新的连接。');
  }
}
function duplicate(ctx: AppContext, userId: string) {
  const found = ctx.db.table('xhs_accounts').findOne({ platform_user_id: userId });
  if (found) throw new PolicyError('account_already_bound', `这个小红书号已绑定为「${found.nickname}」，请在原账号中重新登录`, { account_id: found.id, dealer_id: found.dealer_id });
}

/** Cancelled attempts remain reserved until the browser has stopped and logout succeeds. Never steal a live slot. */
const cleanupRuns = new WeakMap<AppContext, Promise<void>>();
export async function cleanAccountOnboarding(ctx: AppContext): Promise<void> {
  const pending = cleanupRuns.get(ctx); if (pending) return pending;
  const run = cleanAccountOnboardingNow(ctx); cleanupRuns.set(ctx, run);
  try { await run; } finally { if (cleanupRuns.get(ctx) === run) cleanupRuns.delete(ctx); }
}
async function cleanAccountOnboardingNow(ctx: AppContext): Promise<void> {
  const rows = ctx.db.all<AccountOnboarding>("SELECT * FROM account_onboarding WHERE endpoint IS NOT NULL AND state <> 'completed'");
  for (const row of rows) {
    if (cleaning.has(row.id)) continue;
    if (row.state !== 'cancelled' && row.state !== 'failed' && Date.parse(row.expires_at) > ctx.clock.now().getTime()) continue;
    if (row.state === 'cleaning') {
      // A live cleanup retains ownership. After a restart, wait beyond the login and request deadlines before retrying.
      if (cleaning.has(row.id) || ctx.clock.now().getTime() < Date.parse(row.expires_at) + TTL) continue;
    }
    const job = ctx.xhs.auth?.visibleLogin?.status(row.id);
    // Unknown jobs after a restart stay quarantined until the helper's deadline plus its shutdown grace has elapsed.
    if (ctx.xhs.auth?.visibleLogin?.cancel) {
      const stopped = await ctx.xhs.auth.visibleLogin.cancel(row.id);
      if (!stopped.ok) continue;
    } else if (job?.state === 'running' || (!job && ctx.clock.now().getTime() < Date.parse(row.expires_at) + 120_000)) continue;
    const claimed = ctx.db.run("UPDATE account_onboarding SET state = 'cleaning' WHERE id = ? AND state = ?", row.id, row.state);
    if (!claimed.changes) continue;
    cleaning.add(row.id);
    try {
      const result = await ctx.xhs.auth?.logout?.(row.id);
      if (result?.ok) ctx.db.run("UPDATE account_onboarding SET state = 'cancelled', endpoint = NULL, profile = NULL, platform_user_id = NULL WHERE id = ?", row.id);
    } catch { /* Keep the reservation for a later retry. */ }
    finally { cleaning.delete(row.id); ctx.db.run("UPDATE account_onboarding SET state = 'cancelled' WHERE id = ? AND state = 'cleaning'", row.id); }
  }
}

export function onboardingSite(ctx: AppContext, endpoint: string | null): 'mainland' | 'rednote' {
  return ctx.xhs.auth?.instancePool?.list().find(p => endpoint && normalizeEndpointUrl(p.url) === normalizeEndpointUrl(endpoint))?.site ?? 'mainland';
}

const startLanes = new WeakMap<AppContext, Map<string, Promise<unknown>>>();
export async function beginAccountOnboarding(ctx: AppContext, dealerId: string, actor: string, sourceId?: string, site: 'mainland' | 'rednote' = 'mainland', requestId?: string) {
  let lanes = startLanes.get(ctx); if (!lanes) { lanes = new Map(); startLanes.set(ctx, lanes); }
  const key = JSON.stringify([dealerId, actor]);
  const previous = lanes.get(key) ?? Promise.resolve();
  const run = previous.catch(() => {}).then(() => beginFreshAccountOnboarding(ctx, dealerId, actor, sourceId, site, requestId));
  lanes.set(key, run);
  try { return await run; } finally { if (lanes.get(key) === run) lanes.delete(key); }
}

async function beginFreshAccountOnboarding(ctx: AppContext, dealerId: string, actor: string, sourceId?: string, site: 'mainland' | 'rednote' = 'mainland', requestId?: string) {
  if (site !== 'mainland' && site !== 'rednote') throw new ValidationError('site', '请选择小红书或 Rednote');
  ctx.db.table('dealers').require(dealerId);
  if (requestId !== undefined && !/^bind_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(requestId)) throw new ValidationError('request_id', '无效的登录请求');
  if (requestId) {
    const existing = ctx.db.get<AccountOnboarding>('SELECT * FROM account_onboarding WHERE id = ?', requestId);
    if (existing) {
      if (existing.actor !== actor || existing.dealer_id !== dealerId) throw new PolicyError('request_conflict', '登录请求不可复用');
      const existingEndpoint = existing.endpoint ?? (existing.result_account_id ? ctx.db.table('xhs_accounts').require(existing.result_account_id).mcp_endpoint_url : null);
      if ((existing.source_account_id ?? null) !== (sourceId ?? null) || (existingEndpoint && onboardingSite(ctx, existingEndpoint) !== site)) throw new PolicyError('request_conflict', '登录请求参数已变化');
      return getAccountOnboarding(ctx, existing.id, actor, true);
    }
  }
  if (!ctx.xhs.auth?.visibleLogin) throw new PolicyError('login_unavailable', '扫码服务尚未配置，请联系管理员');
  const source = sourceId ? ctx.db.table('xhs_accounts').require(sourceId) : null;
  if (source && (source.dealer_id !== dealerId || source.removed_at)) throw new PolicyError('invalid_fork_source', '只能复制当前门店正在使用的账号配置');
  await cleanupRuns.get(ctx);
  const previous = ctx.db.all<AccountOnboarding>("SELECT * FROM account_onboarding WHERE actor = ? AND dealer_id = ? AND state NOT IN ('completed','cleaning') AND endpoint IS NOT NULL", actor, dealerId);
  for (const prior of previous) {
    update(ctx, prior.id, 'cancelled', '已被新的扫码替换');
    verificationErrors.delete(prior.id);
    const cancelled = await ctx.xhs.auth.visibleLogin.cancel?.(prior.id);
    if (cancelled && !cancelled.ok) throw new PolicyError('login_replacing', '正在关闭上一次登录，请稍后重新获取二维码');
  }
  await cleanAccountOnboarding(ctx);
  const id = requestId ?? newId('bind');
  const platformId = newId('xhs');
  ctx.db.tx(() => {
    const used = new Set([
      ...ctx.db.table('xhs_accounts').findMany({}).map(a => a.mcp_endpoint_url).filter(Boolean),
      ...ctx.db.all<{ endpoint: string }>('SELECT endpoint FROM account_onboarding WHERE endpoint IS NOT NULL').map(a => a.endpoint),
    ].map(x => normalizeEndpointUrl(x!)));
    const pool = ctx.xhs.auth!.instancePool?.list();
    const free = pool?.find(p => (p.site ?? 'mainland') === site && !used.has(normalizeEndpointUrl(p.url)));
    if (!pool && site === 'rednote') throw new PolicyError('login_unavailable', 'Rednote 测试环境尚未配置');
    if (pool && !free) throw new PolicyError('login_capacity_full', '当前没有空闲的登录环境，请稍后重试或联系管理员扩容');
    if (!pool && !ctx.xhs.auth!.localInstance) throw new PolicyError('login_unavailable', '服务器尚未配置独立登录环境');
    ctx.db.run('INSERT INTO account_onboarding (id,dealer_id,actor,platform_account_id,endpoint,state,expires_at,created_at,source_account_id) VALUES (?,?,?,?,?,?,?,?,?)',
      id, dealerId, actor, platformId, free ? normalizeEndpointUrl(free.url) : null, 'preparing', new Date(ctx.clock.now().getTime() + TTL).toISOString(), ctx.clock.iso(), sourceId ?? null);
  });
  try {
    if (!ctx.db.get<AccountOnboarding>('SELECT * FROM account_onboarding WHERE id = ?', id)!.endpoint) {
      const reserved = [...ctx.db.table('xhs_accounts').findMany({}).map(a => a.mcp_endpoint_url), ...ctx.db.all<{ endpoint: string }>('SELECT endpoint FROM account_onboarding WHERE endpoint IS NOT NULL').map(a => a.endpoint)].map(url => url ? portOfUrl(url) : null).filter((x): x is number => x !== null);
      const result = await ctx.xhs.auth.localInstance!.start(id, { reserved_ports: reserved });
      if (!result.ok) throw new PolicyError('login_prepare_failed', result.reason);
      ctx.db.run('UPDATE account_onboarding SET endpoint = ? WHERE id = ?', normalizeEndpointUrl(result.data.url), id);
    }
    active(ctx, attempt(ctx, id, actor));
    // A reused reservation must be logged out before starting the QR helper.
    const logout = await ctx.xhs.auth.logout?.(id);
    if (!logout?.ok) throw new PolicyError('login_cleanup_failed', '登录环境暂时无法安全初始化，请稍后重试');
    active(ctx, attempt(ctx, id, actor));
    const result = await ctx.xhs.auth.visibleLogin.start(id);
    if (!result.ok) throw new PolicyError('login_prepare_failed', result.reason);
    active(ctx, attempt(ctx, id, actor));
    const started = ctx.db.run("UPDATE account_onboarding SET state = 'scanning' WHERE id = ? AND state = 'preparing'", id);
    if (!started.changes) throw new PolicyError('onboarding_cancelled', '本次添加已取消');
    return getAccountOnboarding(ctx, id, actor);
  } catch (err) {
    ctx.db.run("UPDATE account_onboarding SET state = 'failed', detail = '未能准备登录，请重试' WHERE id = ? AND state = 'preparing'", id);
    throw err;
  }
}

export async function getAccountOnboarding(ctx: AppContext, id: string, actor: string, background = false) {
  let row = attempt(ctx, id, actor);
  if (row.state === 'completed') return { id, state: row.state, account_id: row.result_account_id };
  active(ctx, row);
  const job = ctx.xhs.auth?.visibleLogin?.status(id);
  if (row.state === 'scanning' && job?.state === 'failed') {
    update(ctx, id, 'failed', '扫码未完成，请重新添加');
    if (job.detail.includes('Rednote')) throw new PolicyError('unsupported_login_site', '平台使用 Rednote 登录，正在切换到对应的连接。', { next_site: ctx.xhs.auth?.instancePool?.list().some(p => p.site === 'rednote') ? 'rednote' : null });
    throw new PolicyError(/timeout|expired|过期/i.test(job.detail) ? 'login_expired' : 'login_failed', '本次登录未完成');
  }
  if (row.state === 'scanning' && !job) {
    update(ctx, id, 'failed', '登录服务已重启，请重新添加');
    throw new PolicyError('login_interrupted', '登录服务已重启，请重新添加账号');
  }
  if (row.state === 'scanning' && job?.state === 'succeeded') {
    if (verificationErrors.has(id)) {
      const error = verificationErrors.get(id); verificationErrors.delete(id); throw error;
    }
    let probe = inFlight.get(id);
    if (!probe) {
      probe = (async () => {
        const result = await (ctx.xhs.auth!.identity ? ctx.xhs.auth!.identity(id) : ctx.xhs.auth!.status(id, { freshIdentity: true }));
        if (!result.ok || !result.data.logged_in || !result.data.platform_user_id || !result.data.profile?.nickname) throw new PolicyError('identity_unverified', '尚未读到完整的真实身份，请稍后重试核验');
        const current = attempt(ctx, id, actor); active(ctx, current);
        duplicate(ctx, result.data.platform_user_id);
        ctx.db.run("UPDATE account_onboarding SET state = 'verified', profile = ?, platform_user_id = ? WHERE id = ? AND state = 'scanning'", JSON.stringify(result.data.profile), result.data.platform_user_id, id);
      })().finally(() => inFlight.delete(id));
      inFlight.set(id, probe);
      if (background) void probe.catch(error => {
        try {
          const current = attempt(ctx, id, actor);
          if (current.state === 'scanning' && Date.parse(current.expires_at) > ctx.clock.now().getTime()) verificationErrors.set(id, error);
        } catch { /* Runtime shutdown or removed attempt: no consumer remains. */ }
      });
    }
    if (!background) await probe;
    row = attempt(ctx, id, actor);
  }
  const profile = row.profile ? JSON.parse(row.profile) as XhsOwnProfile : null;
  const source = row.source_account_id ? ctx.db.table('xhs_accounts').get(row.source_account_id) : null;
  const phase = row.state === 'verified' ? 'confirm' : job?.state === 'succeeded' ? 'verifying'
    : job?.progress === 'continuing_session' ? 'continuing_session'
    : job?.progress === 'saving_session' ? 'saving_session'
    : job?.progress === 'waiting_confirmation' ? 'waiting_confirmation'
    : job?.progress === 'checking_session' ? 'checking_session'
    : job?.progress === 'unsupported_site' ? 'unsupported_site'
    : job?.qr?.stage === 'verify' || job?.progress === 'security_check' ? 'security_check' : job?.qr ? 'scan' : 'preparing';
  return { id, site: profile?.site ?? job?.site ?? onboardingSite(ctx, row.endpoint), state: row.state, phase, expires_at: row.expires_at, qr: row.state === 'scanning' && job?.state !== 'succeeded' ? job?.qr ?? null : null,
    profile: profile ? { nickname: profile.nickname, red_id: profile.red_id, avatar_url: profile.avatar_url } : null,
    source: source ? { nickname: source.nickname, duties: source.duties ?? [] } : null };
}

export async function cancelAccountOnboarding(ctx: AppContext, id: string, actor: string) {
  const initial = attempt(ctx, id, actor);
  if (initial.state !== 'completed' && initial.state !== 'cleaning') update(ctx, id, 'cancelled');
  let lanes = startLanes.get(ctx); if (!lanes) { lanes = new Map(); startLanes.set(ctx, lanes); }
  const key = JSON.stringify([initial.dealer_id, actor]);
  const previous = lanes.get(key) ?? Promise.resolve();
  const run = previous.catch(() => {}).then(() => cancelAccountOnboardingNow(ctx, id, actor));
  lanes.set(key, run);
  try { return await run; } finally { if (lanes.get(key) === run) lanes.delete(key); }
}
async function cancelAccountOnboardingNow(ctx: AppContext, id: string, actor: string) {
  const row = attempt(ctx, id, actor);
  if (row.state === 'completed') return { cancelled: false, account_id: row.result_account_id };
  if (row.state === 'cleaning') return { cancelled: true };
  update(ctx, id, 'cancelled');
  if (row.endpoint) await ctx.xhs.auth?.visibleLogin?.cancel?.(id);
  await cleanAccountOnboarding(ctx);
  return { cancelled: true };
}

export async function confirmAccountOnboarding(ctx: AppContext, id: string, raw: unknown, actor: string) {
  const row = attempt(ctx, id, actor);
  if (row.state === 'completed') return ctx.db.table('xhs_accounts').require(row.result_account_id!);
  active(ctx, row);
  if (row.state !== 'verified' || !row.endpoint) throw new PolicyError('identity_unverified', '请先完成扫码和身份核验');
  const body = raw as { salesperson_name?: unknown; account_type?: unknown; duties?: unknown };
  if (!body || typeof body.salesperson_name !== 'string' || !body.salesperson_name.trim() || body.salesperson_name.trim().length > 20) throw new ValidationError('salesperson_name', '请填写负责人（最多20字）');
  const duties = body.duties === undefined ? null : parseDuties(body.duties);
  const result = await (ctx.xhs.auth!.identity ? ctx.xhs.auth!.identity(id) : ctx.xhs.auth!.status(id, { freshIdentity: true }));
  if (!result.ok || !result.data.logged_in || result.data.platform_user_id !== row.platform_user_id || !result.data.profile?.nickname) throw new PolicyError('identity_changed', '登录身份已变化，请重新扫码');
  const profile = result.data.profile;
  return ctx.db.tx(() => {
    const current = attempt(ctx, id, actor);
    if (current.state === 'completed') return ctx.db.table('xhs_accounts').require(current.result_account_id!);
    active(ctx, current); duplicate(ctx, row.platform_user_id!);
    const source = row.source_account_id ? ctx.db.table('xhs_accounts').require(row.source_account_id) : null;
    if (source?.removed_at) throw new PolicyError('fork_source_removed', '源账号已移除，请重新添加');
    ctx.db.run('UPDATE account_onboarding SET endpoint = NULL WHERE id = ?', id);
    const account = addAccount(ctx, row.dealer_id, { nickname: profile.nickname!.slice(0,40), account_type: body.account_type ?? source?.account_type ?? 'official', salesperson_name: body.salesperson_name, platform_account_id: row.platform_account_id, mcp_endpoint_url: row.endpoint }, actor);
    const updated = ctx.db.table('xhs_accounts').update(account.id, { duties, forked_from_account_id: source?.id ?? null, platform_user_id: row.platform_user_id, platform_profile: profile, platform_profile_at: ctx.clock.iso(), auth_state: 'authenticated', auth_checked_at: ctx.clock.iso(), auth_detail: '扫码绑定，已核验真实身份', outreach_approval_policy: 'REVIEW_REQUIRED' });
    if (source) {
      const from = ctx.db.table('account_personas').findOne({ account_id: source.id });
      const to = ctx.db.table('account_personas').findOne({ account_id: account.id });
      if (from && to) {
        const { id: _id, account_id: _account, updated_at: _time, ...config } = from;
        ctx.db.table('account_personas').update(to.id, config);
      }
    }
    ctx.db.run("UPDATE account_onboarding SET state = 'completed', result_account_id = ?, profile = NULL WHERE id = ?", account.id, id);
    queueAccountNotes(ctx, account.id);
    if (duties !== null) syncLegacyDutyWorker(ctx, account.id, duties);
    ctx.audit.event({ actor, action: 'account.bound', entity_type: 'xhs_account', entity_id: account.id, details: { duties, forked_from: source?.id ?? null } });
    return updated;
  });
}
