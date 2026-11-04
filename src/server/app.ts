import { FAVICON_ICO, FAVICON_SVG } from './favicon.ts';
import { registerOutreachBatchRoutes } from './api/outreach-batch.ts';
import { startSystemMaintenance } from '../operator/system-maintenance.ts';
import { NAVIGATION_INIT } from './navigation-init.ts';
import { startAccountNotesSync } from '../operator/account-profile-sync.ts';
import { registerWorkerRoutes } from './api/workers.ts';
import { registerAccountOnboardingRoutes } from './api/account-onboarding.ts';
/**
 * HTTP server for the operator console and JSON API (ARCHITECTURE §10.5).
 * Pipeline: route match → session → auth → CSRF → handler → JSON/HTML reply, with structured request logs,
 * consistent error JSON, a 2 MB body limit, /healthz liveness and /readyz readiness.
 */
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AppError, NotFoundError, ValidationError } from '../core/errors.ts';
import { MIGRATIONS } from '../db/schema.ts';
import { describeError } from '../operator/workflow-engine.ts';
import { registerContentRoutes } from './api/content.ts';
import { registerDealerRoutes } from './api/dealers.ts';
import { registerLeadRoutes } from './api/leads.ts';
import { registerNotificationRoutes } from './api/notifications.ts';
import { registerVehicleRoutes } from './api/vehicles.ts';
import { registerOpsRoutes } from './api/ops.ts';
import { registerMediaRoutes } from './api/media.ts';
import { registerPublishingRoutes } from './api/publishing.ts';
import { registerGoalPreviewRoutes } from './api/goal-preview.ts';
import { registerKnowledgeRoutes } from './api/knowledge.ts';
import { registerSalesRoutes } from './api/sales.ts';
import { registerSetupRoutes } from './api/setup.ts';
import { CONSOLE_CSS, CONSOLE_JS, SITE_CSS, SITE_JS } from './assets.ts';
import { siteImage } from './site-images.ts';
import {
  LoginLimiter,
  clientAddress,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  clearSessionCookie,
  isCsrfSafe,
  normalizeOperatorName,
  parseCookies,
  safeEqual,
  sessionCookie,
  signSession,
  verifySession,
} from './auth.ts';
import { checkLogin } from './users.ts';
import { createDemoRequest, markDemoRequestHandled } from './demo-requests.ts';
import { landingPage } from './pages/landing.ts';
import { METHODS, Router, parseJsonBody, readRawBody, sendReply, toErrorReply, type Method, type Reply, type RequestContext } from './http.ts';
import { registerPages } from './pages/index.ts';
import { themeFromRequest } from './pages/shell.ts';
import { bareLayout, esc, markSvg } from './render.ts';
import { serverOptions, type ServerOptions, type ServerRuntime } from './runtime.ts';

const READY_PROBE_TIMEOUT_MS = 8_000;

function safeNext(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/';
  return raw;
}

function loginPage(options: ServerOptions, next: string, error: string | null, rc: RequestContext): string {
  return bareLayout(
    '登录',
    `<div class="login-card stack">
  <a class="login-brand" href="/welcome" aria-label="驭客 Steer 官网">${markSvg()}驭客 Steer</a>
  <div class="login-intro"><h1>登录工作台</h1>
  <p class="muted small">${options.auth_enabled ? '请输入您的姓名和密码。有个人账号的用自己的密码，没有的用门店密码。' : '输入您的名字就能进，系统会记下每一步是谁做的。'}</p></div>
  ${error ? `<div class="banner banner-red" role="alert">${esc(error)}</div>` : ''}
  <form class="stack" method="post" action="/login">
    <input type="hidden" name="next" value="${esc(next)}">
    <label>姓名<input type="text" name="name" required maxlength="40" autocomplete="username"></label>
    ${options.auth_enabled ? '<label>密码<input type="password" name="password" required autocomplete="current-password"></label>' : ''}
    <button class="btn btn-primary" type="submit">登录</button>
  </form>
  <div class="login-footer"><a class="link" href="/welcome">返回官网</a><span>驭客 · 门店运营工作台</span></div>
</div>`,
    themeFromRequest(rc),
  );
}

async function readForm(rc: RequestContext): Promise<Record<string, string>> {
  const type = String(rc.req.headers['content-type'] ?? '');
  if (type.includes('application/json')) {
    const body = await rc.json<Record<string, unknown>>();
    return Object.fromEntries(Object.entries(body ?? {}).map(([k, x]) => [k, typeof x === 'string' ? x : '']));
  }
  return Object.fromEntries(new URLSearchParams((await rc.rawBody()).toString('utf8')));
}

export interface ServerHandle {
  server: Server;
  url: string;
  options: ServerOptions;
  close(): Promise<void>;
}

export function buildRouter(runtime: ServerRuntime, options: ServerOptions): Router {
  const router = new Router();
  const { ctx } = runtime;
  const limiter = new LoginLimiter();

  router.get('/assets/app.css', () => ({ body: CONSOLE_CSS, contentType: 'text/css; charset=utf-8', cacheSeconds: 300 }), { public: true });
  router.get('/assets/navigation-init.js', () => ({ body: NAVIGATION_INIT, contentType: 'text/javascript; charset=utf-8', cacheSeconds: 300 }), { public: true });
  router.get('/assets/app.js', () => ({ body: CONSOLE_JS, contentType: 'text/javascript; charset=utf-8', cacheSeconds: 300 }), { public: true });
  router.get('/assets/site.css', () => ({ body: SITE_CSS, contentType: 'text/css; charset=utf-8', cacheSeconds: 300 }), { public: true });
  router.get('/assets/site.js', () => ({ body: SITE_JS, contentType: 'text/javascript; charset=utf-8', cacheSeconds: 300 }), { public: true });
  router.get(
    '/assets/site/:name',
    (rc) => {
      const body = siteImage(rc.params.name!);
      if (!body) throw new NotFoundError('image', rc.params.name!);
      if (rc.params.name === 'hero-showcase.mp4') {
        const headers: Record<string, string> = { 'accept-ranges': 'bytes' };
        const range = rc.req.headers.range;
        if (range) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(range);
          let start = 0;
          let end = body.length - 1;
          if (!match || (!match[1] && !match[2])) {
            return { status: 416, headers: { ...headers, 'content-range': `bytes */${body.length}` }, body: Buffer.alloc(0) };
          }
          if (!match[1]) start = Math.max(0, body.length - Number(match[2]));
          else { start = Number(match[1]); if (match[2]) end = Math.min(end, Number(match[2])); }
          if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= body.length || (!match[1] && Number(match[2]) === 0)) {
            return { status: 416, headers: { ...headers, 'content-range': `bytes */${body.length}` }, body: Buffer.alloc(0) };
          }
          return { status: 206, body: body.subarray(start, end + 1), contentType: 'video/mp4', headers: { ...headers, 'content-range': `bytes ${start}-${end}/${body.length}` }, cacheSeconds: 86400 };
        }
        return { body, contentType: 'video/mp4', headers, cacheSeconds: 86400 };
      }
      return { body, contentType: rc.params.name === 'steer-display.woff2' ? 'font/woff2' : 'image/webp', cacheSeconds: 86400 };
    },
    { public: true },
  );

  // ── public site: the product page, a demo-request form, and 客户登录 (→ /login) ─────────────────────────────
  // Anonymous visitors of `/` get this page instead of a login redirect; /welcome shows it to anyone.
  router.get('/welcome', (rc) => ({ html: landingPage({ sent: rc.query.get('sent') === '1' }) }), { public: true });
  const demoLimiter = new LoginLimiter(5, 10 * 60 * 1000);
  router.post('/api/demo-requests/:id/handled', (rc) => ({ json: { demo_request: markDemoRequestHandled(ctx, rc.params.id!, rc.actor) } }));
  router.post(
    '/demo-request',
    async (rc) => {
      const key = clientAddress(rc.req, options.trust_proxy);
      const nowMs = Date.now();
      const form = await readForm(rc);
      if (demoLimiter.blocked(key, nowMs)) return { status: 429, html: landingPage({ error: '提交得太频繁了，请稍后再试', values: form }) };
      demoLimiter.fail(key, nowMs);
      try {
        createDemoRequest(ctx, form);
      } catch (e) {
        if (e instanceof ValidationError) return { status: 422, html: landingPage({ error: e.message.replace(/^\w+: /, ''), values: form }) };
        throw e;
      }
      return { redirect: '/welcome?sent=1#demo' };
    },
    { public: true },
  );
  router.get('/favicon.ico', () => ({ body: FAVICON_ICO, contentType: 'image/x-icon', cacheSeconds: 86400 }), { public: true });
  router.get('/favicon.svg', () => ({ body: FAVICON_SVG, contentType: 'image/svg+xml', cacheSeconds: 86400 }), { public: true });

  router.get('/healthz', () => ({ json: { status: 'ok', version: options.version, uptime_s: Math.round((Date.now() - options.started_at_ms) / 1000) } }), { public: true });

  router.get(
    '/readyz',
    async () => {
      const checks: Record<string, unknown> = {};
      let ready = true;
      try {
        ctx.db.get('SELECT 1 AS ok');
        const applied = ctx.db.all<{ version: number }>('SELECT version FROM schema_migrations').map((r) => r.version);
        const pending = MIGRATIONS.filter((m) => !applied.includes(m.version)).map((m) => m.version);
        checks.database = { ok: pending.length === 0, migrations_applied: applied.length, pending };
        if (pending.length > 0) ready = false;
      } catch (err) {
        ready = false;
        checks.database = { ok: false, error: (err as Error).message };
      }
      const provider: Record<string, unknown> = { name: ctx.xhs.name, mode: ctx.xhs.mode };
      try {
        const report = await Promise.race([
          ctx.xhs.capabilities(null),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), READY_PROBE_TIMEOUT_MS).unref()),
        ]);
        if (report) provider.capabilities = Object.fromEntries(Object.values(report.capabilities).map((c) => [c.capability, c.status]));
        else provider.capabilities = 'probe_timeout';
      } catch (err) {
        provider.capabilities = { error: (err as Error).message };
      }
      checks.xhs_provider = provider;
      checks.llm = { status: ctx.llm.status().status };
      return { status: ready ? 200 : 503, json: { status: ready ? 'ready' : 'not_ready', app_env: options.app_env, version: options.version, checks } };
    },
    { public: true },
  );

  router.get('/login', (rc) => ({ html: loginPage(options, safeNext(rc.query.get('next')), null, rc) }), { public: true });

  router.post(
    '/login',
    async (rc) => {
      const key = clientAddress(rc.req, options.trust_proxy);
      const nowMs = Date.now();
      const form = await readForm(rc);
      const next = safeNext(form.next);
      if (limiter.blocked(key, nowMs)) return { status: 429, html: loginPage(options, next, '尝试次数过多，请 10 分钟后再试', rc) };
      const name = normalizeOperatorName(form.name);
      if (!name) return { status: 422, html: loginPage(options, next, '请填写姓名', rc) };
      const check = checkLogin(ctx, name, form.password ?? '', { enabled: options.auth_enabled, password: options.console_password ?? null }, safeEqual);
      if (!check.ok) {
        limiter.fail(key, nowMs);
        ctx.log.warn('console.login_failed', { remote: key, reason: check.reason });
        return { status: 401, html: loginPage(options, next, check.reason === 'disabled' ? '这个账号已停用，请联系管理员' : '姓名或密码不正确', rc) };
      }
      limiter.reset(key);
      const token = signSession(options.session_secret, { sub: check.name, exp: nowMs + SESSION_TTL_MS });
      ctx.audit.event({ actor: `operator:${check.name}`, action: 'console.login', entity_type: 'console', entity_id: 'session', details: { auth_enabled: options.auth_enabled, personal_account: check.personal } });
      return { redirect: next, headers: { 'set-cookie': sessionCookie(token, { secure: options.cookie_secure }) } };
    },
    { public: true },
  );

  router.get('/logout', () => ({ redirect: '/login', headers: { 'set-cookie': clearSessionCookie(options.cookie_secure) } }), { public: true });

  registerDealerRoutes(router, runtime);
  registerLeadRoutes(router, runtime);
  registerOpsRoutes(router, runtime);
  registerNotificationRoutes(router, runtime);
  registerVehicleRoutes(router, runtime);
  registerGoalPreviewRoutes(router, runtime);
  registerSalesRoutes(router, runtime, options);
  registerKnowledgeRoutes(router, runtime);
  registerOutreachBatchRoutes(router, runtime);
  registerSetupRoutes(router, runtime);
  registerAccountOnboardingRoutes(router, runtime);
  registerWorkerRoutes(router, runtime);
  registerContentRoutes(router, runtime);
  registerPublishingRoutes(router, runtime);
  // A vehicle photo is proxied only when the URL is one this installation actually stored on a vehicle.
  registerMediaRoutes(router, {
    isStoredVehicleImage: (url) =>
      runtime.ctx.db
        .all<{ images: string }>("SELECT images FROM vehicles WHERE images LIKE '%' || ? || '%'", url)
        .some((row) => {
          try {
            return (JSON.parse(row.images) as unknown[]).some((i) => typeof i === 'string' && i.trim() === url);
          } catch {
            return false;
          }
        }),
  });
  registerPages(router, { runtime, options });
  return router;
}

export function createServer(runtime: ServerRuntime, overrides: Partial<ServerOptions> = {}): Server & { consoleOptions: ServerOptions } {
  const options = serverOptions(runtime.config, overrides);
  const router = buildRouter(runtime, options);
  const { ctx } = runtime;

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const started = performance.now();
    const methodRaw = (req.method ?? 'GET').toUpperCase();
    let path = '/';
    let status = 500;
    let actor = 'anonymous';
    try {
      const url = new URL(req.url ?? '/', 'http://console.local');
      path = url.pathname;
      const isApi = path.startsWith('/api/') || path.startsWith('/webhooks/');
      if (methodRaw !== 'HEAD' && !(METHODS as readonly string[]).includes(methodRaw)) {
        status = 405;
        sendReply(res, methodRaw, { status, headers: { allow: METHODS.join(', ') }, json: { error: { code: 'method_not_allowed', message: 'method not allowed', details: {} } } });
        return;
      }
      const match = router.match(methodRaw, path);
      if (match.kind === 'not_found') {
        status = 404;
        const reply: Reply = isApi
          ? { status, json: { error: { code: 'not_found', message: `no route for ${methodRaw} ${path}`, details: {} } } }
          : { status, html: bareLayout('页面不存在', '<div class="login-card"><h3>页面不存在</h3><a class="link" href="/">返回总览</a></div>') };
        sendReply(res, methodRaw, reply);
        return;
      }
      if (match.kind === 'method_not_allowed') {
        status = 405;
        sendReply(res, methodRaw, { status, headers: { allow: match.allowed.join(', ') }, json: { error: { code: 'method_not_allowed', message: `allowed: ${match.allowed.join(', ')}`, details: {} } } });
        return;
      }

      const session = verifySession(options.session_secret, parseCookies(req.headers.cookie)[SESSION_COOKIE], Date.now());
      const operator = session?.sub ?? (options.auth_enabled ? '' : '控制台');
      actor = session ? `operator:${session.sub}` : options.auth_enabled ? 'anonymous' : 'operator:console';
      // The product page, not a login wall, is what a stranger opening the domain sees.
      if (!session && options.auth_enabled && path === '/' && (methodRaw === 'GET' || methodRaw === 'HEAD')) {
        sendReply(res, methodRaw, { html: landingPage() });
        return;
      }
      if (!match.route.opts.public) {
        if (options.auth_enabled && !session) {
          status = 401;
          if (isApi || methodRaw !== 'GET') {
            sendReply(res, methodRaw, { status, json: { error: { code: 'unauthorized', message: '请先登录控制台', details: {} } } });
          } else {
            status = 303;
            sendReply(res, methodRaw, { redirect: `/login?next=${encodeURIComponent(path + url.search)}` });
          }
          return;
        }
      }
      if (!isCsrfSafe({ method: methodRaw, headers: req.headers }) && !(path.startsWith('/webhooks/') && match.route.opts.public)) {
        status = 403;
        sendReply(res, methodRaw, { status, json: { error: { code: 'csrf_rejected', message: '缺少 x-console-request 头或来源不一致', details: {} } } });
        return;
      }

      let bodyPromise: Promise<Buffer> | null = null;
      const rawBody = () => (bodyPromise ??= readRawBody(req, options.body_limit));
      const rc: RequestContext = {
        req,
        method: (methodRaw === 'HEAD' ? 'GET' : methodRaw) as Method,
        url,
        path,
        query: url.searchParams,
        params: match.params,
        actor,
        operator: operator || '控制台',
        authenticated: session !== null,
        rawBody,
        json: async <T>() => parseJsonBody(await rawBody()) as T,
      };
      const reply = await match.route.handler(rc);
      status = reply.redirect !== undefined ? (reply.status ?? 303) : (reply.status ?? 200);
      sendReply(res, methodRaw, reply);
    } catch (err) {
      const { reply, internal } = toErrorReply(err);
      status = reply.status ?? 500;
      if (internal) ctx.log.error('http.error', { method: methodRaw, path, error: describeError(err) });
      const wantsHtml = methodRaw === 'GET' && !path.startsWith('/api/') && !path.startsWith('/webhooks/');
      if (wantsHtml) {
        const message = err instanceof AppError ? err.message : '服务器内部错误，请查看服务日志';
        sendReply(res, methodRaw, { status, html: bareLayout('出错了', `<div class="login-card stack"><h3>无法显示此页面</h3><p>${esc(message)}</p><a class="link" href="/">返回总览</a></div>`) });
      } else if (!res.headersSent) {
        sendReply(res, methodRaw, reply);
      } else {
        res.end();
      }
    } finally {
      ctx.log.info('http.request', { method: methodRaw, path, status, ms: Math.round(performance.now() - started), actor });
    }
  };

  const server = createHttpServer((req, res) => {
    void handle(req, res);
  }) as Server & { consoleOptions: ServerOptions };
  server.consoleOptions = options;
  server.headersTimeout = 30_000;
  server.requestTimeout = 120_000;
  return server;
}

/** Listen on config host/port (port 0 → ephemeral). */
export async function startServer(
  runtime: ServerRuntime,
  opts: { host?: string; port?: number; overrides?: Partial<ServerOptions> } = {},
): Promise<ServerHandle> {
  const server = createServer(runtime, opts.overrides);
  const host = opts.host ?? runtime.config.host;
  const port = opts.port ?? runtime.config.port;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const stopNotesSync=startAccountNotesSync(runtime.ctx);
  const stopMaintenance=startSystemMaintenance(runtime.ctx);
  const addr = server.address() as AddressInfo;
  const shownHost = addr.address === '0.0.0.0' || addr.address === '::' ? 'localhost' : addr.address.includes(':') ? `[${addr.address}]` : addr.address;
  const url = `http://${shownHost}:${addr.port}`;
  return {
    server,
    url,
    options: server.consoleOptions,
    close: async () => {
      await stopMaintenance();
      await stopNotesSync();
      return new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}
