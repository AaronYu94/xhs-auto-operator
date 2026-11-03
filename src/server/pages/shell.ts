import { NAV_GROUPS } from '../nav-model.ts';
import { workQueueCount, navCounts } from '../work-queue.ts';
import { isRecentCheck } from './connection-state.ts';
/** Shared page plumbing: dealer resolution, capability snapshots, honest banners and the page wrapper. */
import type { AppContext } from '../../app/context.ts';
import { DEFAULT_TZ } from '../../core/time.ts';
import { getSetupStatus } from '../../operator/onboarding.ts';
import type { CapabilityStatus, Dealer, XhsCapability } from '../../core/types.ts';
import { listDealers } from '../../skills/operations/dealer-brain/index.ts';
import { queryString, type Reply, type RequestContext } from '../http.ts';
import { WORKFLOW_LABEL, ago, esc, hint, href, layout, type AgentStatus, type Banner, type TabKey, type Theme } from '../render.ts';
import { humanProblem, scrubInternals } from '../humanize.ts';
import type { ServerOptions, ServerRuntime } from '../runtime.ts';

export interface PageEnv {
  runtime: ServerRuntime;
  options: ServerOptions;
}

export function resolveDealer(ctx: AppContext, rc: RequestContext): { dealer: Dealer | null; dealers: Dealer[] } {
  const dealers = listDealers(ctx);
  const wanted = queryString(rc.query, 'dealer') ?? queryString(rc.query, 'dealer_id');
  const requested = wanted ? dealers.find((d) => d.id === wanted) : undefined;
  if (requested) return { dealer: requested, dealers };
  // Default to the store that operates the largest active account fleet (ties keep listing order), not simply the
  // first row: a group's flagship store with 5+ accounts is what the operator runs day to day.
  const activeAccounts = new Map<string, number>();
  for (const row of ctx.db.all<{ dealer_id: string; n: number }>("SELECT dealer_id, COUNT(*) AS n FROM xhs_accounts WHERE status = 'active' GROUP BY dealer_id")) {
    activeAccounts.set(row.dealer_id, Number(row.n));
  }
  let dealer: Dealer | null = dealers[0] ?? null;
  for (const d of dealers) if ((activeAccounts.get(d.id) ?? 0) > (dealer ? (activeAccounts.get(dealer.id) ?? 0) : -1)) dealer = d;
  return { dealer, dealers };
}

export const dealerTz = (dealer: Dealer | null): string => dealer?.settings?.timezone || DEFAULT_TZ;

export interface CapabilitySnapshotView {
  status: CapabilityStatus;
  reason: string;
  checked_at: string;
  account_id: string | null;
}

/** Latest recorded probe of a capability for an account (falling back to the provider-level probe). */
export function latestCapability(ctx: AppContext, capability: XhsCapability, accountId: string | null): CapabilitySnapshotView | null {
  const provider = ctx.xhs.name;
  const byAccount = accountId
    ? ctx.db.get<CapabilitySnapshotView>(
        'SELECT status, reason, checked_at, account_id FROM capability_snapshots WHERE provider = ? AND capability = ? AND account_id = ? ORDER BY checked_at DESC LIMIT 1',
        provider,
        capability,
        accountId,
      )
    : undefined;
  if (byAccount) return byAccount;
  return (
    ctx.db.get<CapabilitySnapshotView>(
      'SELECT status, reason, checked_at, account_id FROM capability_snapshots WHERE provider = ? AND capability = ? AND account_id IS NULL ORDER BY checked_at DESC LIMIT 1',
      provider,
      capability,
    ) ?? null
  );
}

/** Latest probe of a capability across the dealer's accounts and the provider level (newest first). */
export function latestCapabilityForDealer(ctx: AppContext, capability: XhsCapability, dealerId: string | null): CapabilitySnapshotView | null {
  const params: string[] = [ctx.xhs.name, capability];
  let scope = 'account_id IS NULL';
  if (dealerId) {
    scope = '(account_id IS NULL OR account_id IN (SELECT id FROM xhs_accounts WHERE dealer_id = ?))';
    params.push(dealerId);
  }
  return (
    ctx.db.get<CapabilitySnapshotView>(
      `SELECT status, reason, checked_at, account_id FROM capability_snapshots WHERE provider = ? AND capability = ? AND ${scope} ORDER BY checked_at DESC LIMIT 1`,
      ...params,
    ) ?? null
  );
}

/** Things waiting for a human (cheap counts for the bell dot on every page). */
export function pendingCount(ctx: AppContext, dealerId: string | null): number {
  if (!dealerId) return 0;
  return workQueueCount(ctx, dealerId);
}

export function honestBanners(env: PageEnv, dealer: Dealer | null, active: TabKey | null = null): Banner[] {
  const { ctx, config } = env.runtime;
  const out: Banner[] = [];
  const dealerParam = dealer ? { dealer: dealer.id } : {};
  // Demo data is announced once, as the 演示数据 tag in the topbar (providerModePill).
  if (ctx.xhs.mode === 'simulation') {
  } else if (ctx.xhs.mode === 'none' || ctx.xhs.mode === 'manual') {
    out.push({
      tone: 'red',
      html: `<b>未连接小红书</b><span>连接账号后可搜索公开内容。</span><a class="link" href="${esc(href('/accounts', dealerParam))}">连接账号 →</a>${hint('先在「账号」页添加你们自己的小红书号并扫码登录，系统才能在公开笔记和评论里找买车的人。')}`,
    });
  } else {
    const search = latestCapabilityForDealer(ctx, 'search_public_content', dealer?.id ?? null);
    if (!search || !isRecentCheck(search.checked_at, ctx.clock.now().getTime())) {
      // Stale/absent evidence is background maintenance, not human work.
    } else if (search.status === 'REQUIRES_AUTH') {
      out.push({
        tone: 'amber',
        html: `<b>账号登录已失效</b><span>公开内容搜索已暂停，请重新扫码登录。</span><a class="link" href="${esc(href('/accounts', dealerParam))}">去扫码登录</a>`,
      });
    } else if (search.status !== 'AVAILABLE') {
      out.push({ tone: 'red', html: `<b>暂时搜不了公开内容</b><span>${esc(humanProblem(search.reason) ?? '')}</span>` });
    }
  }
  if (dealer && ctx.xhs.mode === 'live' && out.length === 0) {
    const needsLogin = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealer.id, removed_at: null, status: 'active' }).filter(account => account.auth_state === 'requires_auth' && isRecentCheck(account.auth_checked_at, ctx.clock.now().getTime()));
    for (const account of needsLogin) out.push({ key: 'account-login:' + account.id, tone: 'amber', html: `<b>${esc(account.nickname)}</b><span>需要重新登录。</span><a class="link" href="${esc(href('/accounts', dealerParam) + '#account-' + encodeURIComponent(account.id))}">扫码登录</a>` });
  }
  if (ctx.xhs.mode !== 'simulation') out.forEach(banner => { banner.placement = 'connection'; });
  // The password warning is real but not actionable by a salesperson, and it is not news on every page: it belongs
  // where someone can do something about it.
  if (!env.options.auth_enabled && (dealer === null || active === 'setup')) {
    out.push({ tone: 'amber', html: `<b>控制台未设置登录密码</b>：访问此地址的用户均可操作，请配置登录保护。${hint('请让搭系统的同事设置一个登录密码，再把网址发给同事使用。')}` });
  }
  // Startup warnings are written for whoever runs the deployment; the log has them in full.
  if (config.warnings.length > 0 && active === 'system') {
    out.push({ tone: 'amber', html: `系统有 ${esc(config.warnings.length)} 项配置需要技术同事检查。${hint(config.warnings.map((w) => scrubInternals(w)).filter(Boolean))}` });
  }
  return out;
}

export interface PageInput {
  title: string;
  active: TabKey | null;
  dealer: Dealer | null;
  dealers: Dealer[];
  h1: string;
  /** what this page is for, behind the 「?」 next to the title — never written out under it */
  help?: string | readonly string[];
  subtitle: string;
  body: string;
  exceptions?: number;
  extraBanners?: Banner[];
  /** the page renders its own hero instead of the title row (今日) */
  hideHead?: boolean;
}

export const THEME_COOKIE = 'st_theme';
export const RAIL_COOKIE = 'st_rail';

/** The operator collapsed the nav to icons. Read server-side so the shell never renders wide and then snaps shut. */
export function railFromRequest(rc: RequestContext): boolean {
  return (rc.req.headers.cookie ?? '').split(';').some(value => value.trim() === `${RAIL_COOKIE}=1`);
}

/** The operator's explicit light / dark choice (cookie set by the theme toggle); null = follow the system. */
export function themeFromRequest(rc: RequestContext): Theme | null {
  const raw = rc.req.headers.cookie ?? '';
  const value = raw.split(';').map(part => part.trim()).find(part => part.startsWith(`${THEME_COOKIE}=`))?.split('=')[1];
  return value === 'light' || value === 'dark' ? value : null;
}

/**
 * What Steer is doing, from real workflow runs only: the running run (newest first), else the last finished one,
 * else idle. Never a rotating sample text.
 */
export function agentStatus(ctx: AppContext, dealerId: string | null): AgentStatus {
  const nowMs = ctx.clock.now().getTime();
  const scope = dealerId ? '(dealer_id = ? OR dealer_id IS NULL)' : '1 = 1';
  const params = dealerId ? [dealerId] : [];
  const running = ctx.db.get<{ workflow: string; started_at: string }>(
    `SELECT workflow, started_at FROM workflow_runs WHERE status = 'RUNNING' AND ${scope} ORDER BY started_at DESC LIMIT 1`,
    ...params,
  );
  if (running) {
    return { running: true, html: `正在执行：<b>${esc(WORKFLOW_LABEL[running.workflow] ?? running.workflow)}</b>`, since: running.started_at, sinceLabel: `${ago(running.started_at, nowMs)}开始` };
  }
  const last = ctx.db.get<{ workflow: string; status: string; finished_at: string | null; started_at: string }>(
    `SELECT workflow, status, finished_at, started_at FROM workflow_runs WHERE status <> 'RUNNING' AND ${scope} ORDER BY COALESCE(finished_at, started_at) DESC LIMIT 1`,
    ...params,
  );
  if (last) {
    const at = last.finished_at ?? last.started_at;
    const verb = last.status === 'SUCCEEDED' ? '完成了' : last.status === 'FAILED' ? '运行失败：' : '结束了';
    return { running: false, html: `最近任务${verb}<b>${esc(WORKFLOW_LABEL[last.workflow] ?? last.workflow)}</b>`, since: at, sinceLabel: ago(at, nowMs) };
  }
  return { running: false, html: '暂无执行记录', since: null, sinceLabel: null };
}

export function renderPage(env: PageEnv, rc: RequestContext, p: PageInput): Reply {
  const pageName = p.h1 === '获客结果' ? '获客结果' : (rc.path === '/setup' && !p.dealer) ? undefined : NAV_GROUPS.flatMap(group => group.items).find(item => item.path === rc.path && !item.hash)?.label;
  const contextual = p.extraBanners ?? [];
  const baseNotices = honestBanners(env, p.dealer, p.active);
  // Merge only the same account issue; research and other accounts remain independently visible.
  const notices = baseNotices.filter(n => !n.key || !contextual.some(c => c.key === n.key));
  const allNotices = [...notices, ...contextual];
  if (!allNotices.some(n => n.key?.startsWith('account-login:'))) allNotices.push(...setupBanners(env, p));
  return {
    html: layout({
      title: pageName ?? p.title,
      active: p.active,
      dealerId: p.dealer?.id ?? null,
      dealers: p.dealers.map((d) => ({ id: d.id, name: d.name })),
      operator: rc.operator,
      authEnabled: env.options.auth_enabled,
      provider: { name: env.runtime.ctx.xhs.name, mode: env.runtime.ctx.xhs.mode },
      exceptions: p.exceptions ?? pendingCount(env.runtime.ctx, p.dealer?.id ?? null),
      navCounts: navCounts(env.runtime.ctx, p.dealer?.id ?? null),
      banners: allNotices,
      theme: themeFromRequest(rc),
      railCollapsed: railFromRequest(rc),
      agent: agentStatus(env.runtime.ctx, p.dealer?.id ?? null),
      hideHead: p.hideHead ?? (['/operations', '/leads', '/conversations', '/content', '/vehicles', '/accounts', '/workers', '/setup', '/intel', '/system'].includes(rc.path) && rc.query.get('new') !== '1' && !(rc.path === '/setup' && !p.dealer)),
      h1: `${pageName ? esc(pageName) : p.h1}${p.help ? hint(p.help) : ''}`,
      subtitle: p.subtitle,
      body: p.body,
    }),
  };
}

/** Initial setup guidance uses the same quiet header entry as connection recovery. */
function setupBanners(env: PageEnv, p: PageInput): Banner[] {
  if (!p.dealer || p.active === 'setup' || p.active === 'overview') return [];
  const status = getSetupStatus(env.runtime.ctx, p.dealer.id);
  if (status.ready) return [];
  // 账号 is where an account blocker is fixed: repeating it above the very buttons that fix it is noise.
  if (p.active === 'accounts' && (status.blocker ?? '').includes('账号')) return [];
  return [
    {
      tone: 'amber',
      placement: 'connection',
      html: `<b>${status.accounts_active ? '连接小红书账号' : '添加第一个账号'}</b><span>${status.accounts_active ? '扫码登录后可下达目标和运行任务。已有客户资料不受影响。' : '添加并连接门店账号，即可开始寻客。'}</span><a class="link" href="${esc(href('/accounts', { dealer: p.dealer.id }))}">${status.accounts_active ? '前往连接' : '添加账号'}</a>`,
    },
  ];
}

export function noDealerBody(): string {
  return `<div class="empty"><h2 class="panel-title">还没有门店</h2>
<p class="muted">系统不内置任何门店、品牌或账号。请先填写您自己的门店信息，再添加您自己的小红书账号并扫码登录，之后才能开始获客。</p>
<a class="btn btn-primary" href="/setup">开始设置</a>
</div>`;
}

export function dateLabel(iso: string, tz: string): string {
  return new Intl.DateTimeFormat('zh-CN', { timeZone: tz, month: 'long', day: 'numeric', weekday: 'long' }).format(new Date(iso));
}
