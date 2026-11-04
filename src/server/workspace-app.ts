import { FAVICON_LINKS } from './favicon.ts';
import { consoleMetrics } from './console-metrics.ts';
import { GLOBAL_TASK_SCRIPT } from './global-task-progress.ts';
import { ROVI_SCRIPT } from './rovi.ts';
import { TOKENS_CSS } from './tokens.ts';
import { SHELL_CSS } from './shell-css.ts';
import { buildRunView } from './pages/run-view.ts';
import { workspaceOperations } from './workspace-operations.ts';
import { automaticFollowingLeadIds, messageQueue } from './message-queue.ts';
import { workQueue } from './work-queue.ts';
import { workspaceFunnel, responseSpeed } from './workspace-insights.ts';
/** Live workspace UI. Reads existing domain tables; all mutations stay in established guarded flows. */
import { readFileSync, existsSync } from 'node:fs';
import { basename } from 'node:path';
import type { AppContext } from '../app/context.ts';
import type { Router } from './http.ts';
import type { PageEnv } from './pages/shell.ts';
import { resolveDealer, pendingCount } from './pages/shell.ts';
import { NotFoundError } from '../core/errors.ts';
import { xhsImageSrc } from './api/media.ts';

const dist = new URL('../../frontend/dist/', import.meta.url);
export function workspaceBuilt(): boolean { return existsSync(new URL('index.html', dist)); }
export function workspaceHtml(): string { return readFileSync(new URL('index.html', dist), 'utf8').replace('</head>', `${FAVICON_LINKS}<style id="st-tokens">${TOKENS_CSS}${SHELL_CSS}</style></head>`).replace('</body>', GLOBAL_TASK_SCRIPT + ROVI_SCRIPT + '</body>'); }
export function workspaceData(ctx: AppContext, dealerId: string, schedulerEnabled: boolean | null = null) {
  const dealer = ctx.db.table('dealers').get(dealerId);
  if (!dealer) throw new NotFoundError('dealer', dealerId);
  const accounts = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId, removed_at: null }).map(a => ({
    id: a.id, nickname: a.nickname, status: a.status, account_type: a.account_type,
    auth_state: a.auth_state, auth_checked_at: a.auth_checked_at, salesperson_name: a.salesperson_name,
    avatar_url: xhsImageSrc(a.platform_profile?.avatar_url), site: a.platform_profile?.site ?? 'mainland',
  }));
  const messages = messageQueue(ctx,dealerId);
  const leads = ctx.db.table('leads').findMany({dealer_id:dealerId}).filter(l => !l.suppressed);
  const human = new Set(messages.filter(m => m.bucket === 'needs_human').map(m => m.lead_id));
  for (const c of ctx.db.all<{lead_id:string}>(`SELECT c.lead_id FROM conversations c JOIN leads l ON l.id=c.lead_id WHERE l.dealer_id=? AND l.suppressed=0 AND c.needs_human=1 AND c.status<>'closed'`,dealerId)) human.add(c.lead_id);
  const following = automaticFollowingLeadIds(messages);
  return {
    automatic_messaging: Boolean(ctx.automaticMessaging?.enabled),
    contact_outcomes: { following: following.size, needs_human:human.size, captured:leads.filter(l=>l.contact.phone?.trim() || l.contact.wechat?.trim()).length, phone:leads.filter(l=>l.contact.phone?.trim()).length, wechat:leads.filter(l=>l.contact.wechat?.trim()).length },
    captured_at: ctx.clock.iso(), live: true, timezone: dealer.settings.timezone || 'Asia/Shanghai',
    provider_mode: ctx.xhs.mode,
    metrics: consoleMetrics(ctx, dealerId),
    operations: workspaceOperations(ctx, dealerId, schedulerEnabled),
    dealer: { id: dealer.id, name: dealer.name, city: dealer.city, address: dealer.address },
    dealers: ctx.db.table('dealers').findMany().map(d => ({ id: d.id, name: d.name })),
    insights: { funnel: workspaceFunnel(ctx, dealerId), speed: responseSpeed(ctx, dealerId) },
    queue: workQueue(ctx, dealerId), accounts, pending_total: pendingCount(ctx, dealerId),
    vehicles: ctx.db.table('vehicles').findMany({ group_id: dealer.group_id }).filter(v => !v.archived_at).map(v => ({ id:v.id, model_zh:v.model_zh, brand_zh:v.brand_zh, trim:v.trim, model_year:v.model_year })),
    posts: ctx.db.all('SELECT id, account_id, title, body, topic, model, images, status, created_at, updated_at FROM posts WHERE dealer_id = ? ORDER BY CASE WHEN status = \'IN_REVIEW\' THEN 0 ELSE 1 END, updated_at DESC LIMIT 200', dealerId).map(p => ({ ...p, images: undefined, image_count: (() => { try { const images = JSON.parse(String(p.images ?? '[]')); return Array.isArray(images) ? images.length : 0; } catch { return 0; } })() })),
    post_counts: ctx.db.all('SELECT status, COUNT(*) AS count FROM posts WHERE dealer_id = ? GROUP BY status', dealerId),
    outreach_counts: ctx.db.all('SELECT o.status, COUNT(*) AS count FROM outreach o JOIN leads l ON l.id=o.lead_id WHERE l.dealer_id = ? GROUP BY o.status', dealerId),
    goals: ctx.db.all('SELECT id, text, status, created_at, updated_at FROM operator_goals WHERE dealer_id = ? ORDER BY created_at DESC LIMIT 50', dealerId),
    runs: ctx.db.table('workflow_runs').findMany({ dealer_id: dealerId }, { orderBy: 'started_at DESC', limit: 20 }).map(run => {
      const view = buildRunView(run, ctx.db.table('workflow_steps').findMany({ run_id: run.id }), [], false);
      return { id: run.id, goal_id: run.goal_id, workflow: run.workflow, status: run.status, started_at: run.started_at, finished_at: run.finished_at, outcome: view.outcome, outcome_label: view.outcome_label };
    }),
    workers: ctx.db.all('SELECT id, name, status FROM workers WHERE dealer_id = ? AND status <> \'archived\' ORDER BY created_at DESC', dealerId),
  };
}
export function registerWorkspace(router: Router, env: PageEnv): void {
  router.get('/workspace', rc => {
    const dealer = resolveDealer(env.runtime.ctx, rc).dealer;
    if (!dealer) return { html: workspaceHtml(), cacheSeconds: 0 };
    const data = JSON.stringify(workspaceData(env.runtime.ctx, dealer.id, env.runtime.config.scheduler.enabled)).replaceAll('<', '\\u003c');
    return { html: workspaceHtml().replace('<div id="root"></div>', `<script type="application/json" id="workspace-initial-data">${data}</script><div id="root"></div>`), cacheSeconds: 0 };
  });
  router.get('/api/workspace', rc => {
    const requested = rc.query.get('dealer') ?? rc.query.get('dealer_id');
    const dealer = requested ? env.runtime.ctx.db.table('dealers').get(requested) : resolveDealer(env.runtime.ctx, rc).dealer;
    if (!dealer) throw new NotFoundError('dealer', requested ?? 'default');
    return { json: workspaceData(env.runtime.ctx, dealer.id, env.runtime.config.scheduler.enabled), cacheSeconds: 0 };
  });
  router.get('/assets/workspace/assets/:name', rc => {
    const name = rc.params.name!;
    if (basename(name) !== name || !/^[\w.-]+\.(js|css)$/.test(name)) throw new NotFoundError('asset', name);
    try { return { body: readFileSync(new URL(`assets/${name}`, dist)), contentType: name.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8', cacheSeconds: 3600 }; }
    catch { throw new NotFoundError('asset', name); }
  }, { public: true });
}
