/**
 * Login agent: opens login windows for instances whose state the console may not write.
 *
 * On a server the instances run as their own user (deploy/systemd/xhs-mcp@.service) and the console as another, so the
 * console cannot write an instance's cookies.json. The agent (`node src/cli.ts login-agent`,
 * deploy/systemd/xhs-login-agent.service) runs as the instances' user, opens the visible login window under a virtual
 * display and takes requests through a spool directory both users share:
 *
 *   console → `<instance>.request`   empty for initial binding, or the expected 24-hex platform UID
 *   agent   → renames it to `<instance>.running`, runs the helper with `-qr <instance>.qr.png`, then writes
 *             `<instance>.result` ({ok, detail}) and removes `.running`
 *
 * While the job runs the console shows `<instance>.qr.png` (the real window's QR code, see visible-login.ts), so a store
 * logs in by scanning it in the console: nobody needs to see the server's screen. Windows are only opened for instance
 * directories that already exist, at most MAX_WINDOWS at a time (each is a full browser).
 */
import { randomUUID } from 'node:crypto';
import { accessSync, chmodSync, closeSync, constants, existsSync, fstatSync, linkSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { INSTANCE_NAME_RE, readVerifiedLoginSite, runVisibleLoginHelper, type VisibleLoginOutcome, type VisibleLoginRunner } from './visible-login.ts';

export const MAX_WINDOWS = 2;
/** How long the console waits for the agent to pick a request up before saying it is not running. */
export const AGENT_PICKUP_MS = 20_000;

const REQUEST = '.request';
const RUNNING = '.running';
const RESULT = '.result';

export const agentQrPath = (spoolDir: string, instance: string): string => join(spoolDir, `${instance}.qr.png`);

const removeQuietly = (path: string): void => {
  try {
    unlinkSync(path);
  } catch {
    // already gone
  }
};

function writeResult(spoolDir: string, instance: string, outcome: VisibleLoginOutcome): void {
  const tmp = join(spoolDir, `.${instance}${RESULT}.tmp`);
  writeFileSync(tmp, JSON.stringify({ ok: outcome.ok, detail: outcome.detail.slice(0, 300) }), { mode: 0o640 });
  renameSync(tmp, join(spoolDir, `${instance}${RESULT}`));
}

function readResult(path: string): VisibleLoginOutcome | null {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { ok?: unknown; detail?: unknown };
    return { ok: parsed.ok === true, detail: typeof parsed.detail === 'string' ? parsed.detail.slice(0, 300) : 'login agent reported no detail' };
  } catch {
    return null;
  }
}

// ── console side ──────────────────────────────────────────────────────────────

export interface AgentLoginRequest {
  spoolDir: string;
  instance: string;
  timeoutMs: number;
  expectedPlatformUserId?: string;
  pickupMs?: number;
  pollMs?: number;
  /** injectable for tests */
  sleep?: (ms: number) => Promise<void>;
}

export type AgentLoginRunner = (req: AgentLoginRequest) => Promise<VisibleLoginOutcome>;

function expectedLoginAccount(path: string): string | undefined {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || (stat.size !== 0 && stat.size !== 24)) throw new Error('invalid login request');
    if (stat.size === 0) return undefined;
    const raw = Buffer.alloc(25);
    const n = readSync(fd, raw, 0, raw.length, 0);
    const uid = raw.subarray(0, n).toString('utf8');
    if (n !== 24 || !/^[a-f0-9]{24}$/.test(uid)) throw new Error('invalid login request');
    return uid;
  } finally { closeSync(fd); }
}

/** Ask the agent for a login window and wait for its result; never throws. */
export const requestAgentLogin: AgentLoginRunner = async (req) => {
  if (!INSTANCE_NAME_RE.test(req.instance) || (req.expectedPlatformUserId !== undefined && !/^[a-f0-9]{24}$/.test(req.expectedPlatformUserId))) return { ok: false, detail: 'invalid login request' };
  const sleep = req.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const pollMs = req.pollMs ?? 1000;
  const base = join(req.spoolDir, req.instance);
  removeQuietly(base + RESULT);
  // A window already open for this instance (e.g. requested before the console restarted) is waited on, not doubled.
  if (!existsSync(base + RUNNING)) {
    const candidate = join(req.spoolDir, `.${req.instance}.${randomUUID()}.tmp`);
    try {
      // Publish only after the expected UID is completely written. An empty
      // file is a distinct request for a genuinely unbound slot.
      writeFileSync(candidate, req.expectedPlatformUserId ?? '', { flag: 'wx' });
      // The agent owns the restricted spool but runs under a different
      // primary group; the operator service's 0077 umask is otherwise too strict.
      chmodSync(candidate, 0o644);
      linkSync(candidate, base + REQUEST);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') return { ok: false, detail: `could not reach the login agent (${req.spoolDir}): ${(err as Error).message}` };
    } finally {
      removeQuietly(candidate);
    }
  }
  const started = Date.now();
  const deadline = started + req.timeoutMs + 120_000;
  while (Date.now() < deadline) {
    await sleep(pollMs);
    const result = readResult(base + RESULT);
    if (result) {
      removeQuietly(base + RESULT);
      return result;
    }
    if (Date.now() - started > (req.pickupMs ?? AGENT_PICKUP_MS) && existsSync(base + REQUEST) && !existsSync(base + RUNNING)) {
      removeQuietly(base + REQUEST);
      return { ok: false, detail: 'the login agent did not pick the request up (is xhs-login-agent running?)' };
    }
  }
  return { ok: false, detail: 'the login agent reported no result in time' };
};

/** Acknowledge only after the agent has stopped the old helper, including queued requests. */
export async function requestAgentCancel(
  spoolDir: string,
  instance: string,
  timeoutMs = 15000,
  onlyIfPending = false,
): Promise<VisibleLoginOutcome> {
  if (!INSTANCE_NAME_RE.test(instance)) return { ok: false, detail: 'invalid instance' };
  const base = join(spoolDir, instance);
  if (onlyIfPending) {
    try { accessSync(spoolDir, constants.R_OK | constants.X_OK); } catch { return { ok: false, detail: 'could not inspect login agent requests' }; }
    if (!existsSync(base + REQUEST) && !existsSync(base + RUNNING) && !existsSync(base + '.cancel')) {
      return { ok: true, detail: 'no pending login agent request' };
    }
  }
  try { writeFileSync(base + '.cancel', '', { mode: 0o640 }); } catch { return { ok: false, detail: 'could not request login cancellation' }; }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 100));
    if (!existsSync(base + '.cancel') && !existsSync(base + RUNNING) && !existsSync(base + REQUEST)) return { ok: true, detail: 'previous login stopped' };
  }
  return { ok: false, detail: 'previous login has not stopped yet' };
}

// ── agent side ────────────────────────────────────────────────────────────────

export interface LoginAgentOptions {
  /** Only true when the service manager guarantees the previous cgroup was terminated. */
  priorHelpersStopped?: boolean;
  spoolDir: string;
  /** instance state dirs: <dataDir>/<instance>/cookies.json */
  dataDir: string;
  helperPath: string;
  timeoutMs: number;
  /** e.g. ['xvfb-run', '-a'] when there is no display */
  wrapper?: string[];
  /** environment the window's browser needs on top of the instance's own dirs (XDG_CACHE_HOME = where the browser is) */
  env?: Record<string, string>;
  pollMs?: number;
  log?: (line: string) => void;
  /** injectable for tests */
  run?: VisibleLoginRunner;
  signal?: AbortSignal;
}

/** Serve login requests until `signal` aborts. Resolves when stopped and every open window has finished. */
export async function runLoginAgent(opts: LoginAgentOptions): Promise<void> {
  const run = opts.run ?? runVisibleLoginHelper;
  const log = opts.log ?? (() => {});
  const active = new Map<string, Promise<void>>();
  const controllers = new Map<string, AbortController>();
  const orphaned = new Set<string>();
  // A `.running` left by a previous agent belongs to a window that no longer exists: report it as failed.
  for (const file of readdirSync(opts.spoolDir)) {
    if (!file.endsWith(RUNNING)) continue;
    const instance = file.slice(0, -RUNNING.length);
    if (opts.priorHelpersStopped && INSTANCE_NAME_RE.test(instance)) writeResult(opts.spoolDir, instance, { ok: false, detail: 'login agent restarted while the window was open' });
    if (opts.priorHelpersStopped) removeQuietly(join(opts.spoolDir, file));
    else orphaned.add(instance);
  }
  const serve = (instance: string) => {
    const base = join(opts.spoolDir, instance);
    try {
      renameSync(base + REQUEST, base + RUNNING);
    } catch {
      return; // withdrawn in the meantime
    }
    const controller = new AbortController(); controllers.set(instance, controller);
    const dir = join(opts.dataDir, instance);
    const job = (async () => {
      let outcome: VisibleLoginOutcome;
      let expectedPlatformUserId: string | undefined;
      let valid = true;
      try { expectedPlatformUserId = expectedLoginAccount(base + RUNNING); } catch { valid = false; }
      if (!valid) {
        outcome = { ok: false, detail: 'invalid login request' };
      } else if (!existsSync(dir)) {
        outcome = { ok: false, detail: `no state directory for instance ${instance}` };
      } else {
        for (const sub of ['config', 'tmp']) mkdirSync(join(dir, sub), { recursive: true, mode: 0o700 });
        log(`login window for ${instance}`);
        outcome = await run({
          signal: controller.signal,
          expectedPlatformUserId,
          helperPath: opts.helperPath,
          cookiesPath: join(dir, 'cookies.json'),
          timeoutMs: opts.timeoutMs,
          qrPath: agentQrPath(opts.spoolDir, instance),
          wrapper: opts.wrapper,
          env: { ...opts.env, HOME: dir, XDG_CONFIG_HOME: join(dir, 'config'), TMPDIR: join(dir, 'tmp') },
        }).catch((err: unknown) => ({ ok: false, detail: `login helper failed: ${(err as Error)?.message ?? String(err)}` }));
        if (outcome.ok) {
          const site = readVerifiedLoginSite(join(dir, 'cookies.json'));
          if (!site && existsSync(join(dir, 'cookies.json.continuation'))) outcome={ok:false,detail:'verified login site missing'};
          if (site) {
            try { writeFileSync(base+'.site.tmp',site,{mode:0o640});renameSync(base+'.site.tmp',base+'.site'); }
            catch { outcome={ok:false,detail:'could not persist verified login site'}; }
          }
        }
        log(`login window for ${instance}: ${outcome.ok ? 'logged in' : outcome.detail}`);
      }
      try {
        writeResult(opts.spoolDir, instance, outcome);
      } finally {
        removeQuietly(base + RUNNING);
        removeQuietly(base + '.cancel');
        for (const suffix of ['.qr.png','.qr.png.stage','.qr.png.progress','.qr.png.site']) removeQuietly(base + suffix);
      }
    })().finally(() => { active.delete(instance); controllers.delete(instance); });
    active.set(instance, job);
  };
  const tick = () => {
    let files: string[];
    try {
      files = readdirSync(opts.spoolDir);
    } catch (err) {
      log(`cannot read ${opts.spoolDir}: ${(err as Error).message}`);
      return;
    }
    for (const file of files.filter(f => f.endsWith('.cancel'))) {
      const instance = file.slice(0, -7);
      if (!INSTANCE_NAME_RE.test(instance)) { removeQuietly(join(opts.spoolDir,file)); continue; }
      const base = join(opts.spoolDir, instance);
      removeQuietly(base + REQUEST);
      if (orphaned.has(instance)) continue; // Never acknowledge an unknown detached process as stopped.
      if (active.has(instance)) controllers.get(instance)?.abort();
      else { writeResult(opts.spoolDir, instance, { ok: false, detail: 'login cancelled' }); removeQuietly(base + RUNNING); removeQuietly(base + '.cancel'); }
    }
    for (const file of files.sort()) {
      if (!file.endsWith(REQUEST)) continue;
      const instance = file.slice(0, -REQUEST.length);
      if (!INSTANCE_NAME_RE.test(instance)) {
        removeQuietly(join(opts.spoolDir, file));
        continue;
      }
      if (orphaned.has(instance) || active.has(instance) || active.size >= MAX_WINDOWS) continue; // waits for a free window
      serve(instance);
    }
  };
  await new Promise<void>((resolve) => {
    const timer = setInterval(tick, opts.pollMs ?? 1000);
    tick();
    const stop = () => {
      clearInterval(timer);
      resolve();
    };
    if (opts.signal?.aborted) stop();
    else opts.signal?.addEventListener('abort', stop, { once: true });
  });
  await Promise.allSettled([...active.values()]);
}
