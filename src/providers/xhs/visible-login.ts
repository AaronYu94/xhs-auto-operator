/**
 * Visible-browser login for a local xiaohongshu-mcp instance.
 *
 * Xiaohongshu rejects QR logins scanned from a headless browser (the phone shows "fail to login" and the instance never
 * sees the scan), so logging in needs a real browser window. The login helper (tools/xhs-visible-login, built against
 * the local xiaohongshu-mcp source so browser binary and fingerprint seed match the instance) opens that window, waits
 * for the scan and writes the instance's cookies file. The running instance loads that file on its next browser launch,
 * so it does not need a restart.
 *
 * Helper protocol: `<helper> -timeout <seconds> [-qr <png>]` with COOKIES_PATH in the environment; its output contains
 * exactly one of LOGIN_OK / LOGIN_TIMEOUT / LOGIN_FAILED. With -qr it also copies the QR code its window shows to <png>
 * and the step it belongs to ('login' / 'verify') to <png>.stage, and removes both when it exits: the console shows that
 * image, so the window can be scanned where nobody can see it (a server under a virtual display, see login-agent.ts).
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { LOGIN_QR_STAGES, type LoginQrStage, type XhsVisibleLoginJob } from './types.ts';

export interface VisibleLoginRequest {
  signal?: AbortSignal;
  helperPath: string;
  cookiesPath: string;
  timeoutMs: number;
  expectedPlatformUserId?: string;
  /** where the helper copies the window's QR code (absent = it does not) */
  qrPath?: string;
  /** extra environment for the helper (the login agent sets the instance's HOME / TMPDIR) */
  env?: Record<string, string>;
  /** run the helper through this wrapper, e.g. ['xvfb-run', '-a'] for a virtual display */
  wrapper?: string[];
}

export interface VisibleLoginOutcome {
  ok: boolean;
  detail: string;
}

export type VisibleLoginRunner = (req: VisibleLoginRequest) => Promise<VisibleLoginOutcome>;

export const DEFAULT_VISIBLE_LOGIN_TIMEOUT_MS = 5 * 60_000;
/** Instance names double as directory names under the data dir (same rule as scripts/xhs-mcp-fleet.sh). */
export const INSTANCE_NAME_RE = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/;

const MARKER_RE = /^LOGIN_(OK|TIMEOUT|FAILED)(?::|$)/;

/** The QR code a running helper copied out of its window, or null when there is none (yet). Never throws. */
export function readLoginQr(qrPath: string): { stage: LoginQrStage; image_data_url: string } | null {
  try {
    const stage = readFileSync(`${qrPath}.stage`, 'utf8').trim();
    const png = readFileSync(qrPath);
    if (!(LOGIN_QR_STAGES as readonly string[]).includes(stage) || png.length === 0 || png.length > 256 * 1024) return null;
    // Only a PNG is ever shown (the helper decodes the page's data: URL); anything else is not ours.
    if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
    return { stage: stage as LoginQrStage, image_data_url: `data:image/png;base64,${png.toString('base64')}` };
  } catch {
    return null;
  }
}
const MAX_OUTPUT_CHARS = 64 * 1024;
export function readLoginSite(path: string): 'mainland' | 'rednote' | null {
  try { const site=readFileSync(path,'utf8').trim();return site==='mainland'||site==='rednote'?site:null; } catch { return null; }
}

/** The private snapshot binds site to cookies; the sidecar is legacy configuration only. */
export function readVerifiedLoginSite(path: string): 'mainland' | 'rednote' | null {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as { verified_uid?: unknown; verified_site?: unknown; cookies?: unknown };
    if ((typeof value?.verified_uid === 'string' && /^[a-f0-9]{24}$/.test(value.verified_uid) ||
        value?.verified_uid === undefined && Array.isArray(value?.cookies) && value.cookies.length === 0) &&
        (value.verified_site === 'mainland' || value.verified_site === 'rednote')) return value.verified_site;
  } catch { /* untouched legacy snapshot */ }
  return readLoginSite(path + '.site');
}

export function readLoginProgress(qrPath: string): XhsVisibleLoginJob['progress'] {
  try {
    const stage = readFileSync(qrPath + '.progress', 'utf8').trim();
    return ['waiting_scan','waiting_confirmation','security_check','saving_session','checking_session','unsupported_site','continuing_session'].includes(stage)
      ? stage as XhsVisibleLoginJob['progress'] : null;
  } catch { return null; }
}

/** Pull the helper's verdict line out of its (logrus) output. */
export function parseHelperOutput(output: string, exitCode: number | null): VisibleLoginOutcome {
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const message = (line: string) => /msg="((?:[^"\\]|\\.)*)"/.exec(line)?.[1] ?? line;
  const markers = lines.map(message).filter(line => MARKER_RE.test(line));
  if (markers.length === 1) {
    const ok = MARKER_RE.exec(markers[0])?.[1] === 'OK';
    if (ok && (exitCode !== 0 || !output.endsWith('\n'))) return { ok: false, detail: 'login helper did not finish successfully' };
    return { ok, detail: markers[0].slice(0, 300) };
  }
  if (markers.length > 1) return { ok: false, detail: 'login helper returned conflicting results' };
  const last = lines.at(-1);
  return { ok: false, detail: `login helper exited (code ${exitCode ?? 'signal'}) without a result${last ? `: ${message(last).slice(0, 300)}` : ''}` };
}

/** Run the helper as a child process; never throws. */
export const runVisibleLoginHelper: VisibleLoginRunner = (req) =>
  new Promise((resolve) => {
    const env: NodeJS.ProcessEnv = { ...process.env, ...req.env, COOKIES_PATH: req.cookiesPath };
    // Same rule as the fleet script: no proxies, no pinned fingerprint seeds (the seed lives in the cookies file).
    delete env.XHS_PROXY;
    delete env.XHS_FP_SEED;
    let output = '';
    let truncated = false;
    const collect = (chunk: Buffer) => {
      if (truncated) return;
      output += chunk.toString('utf8');
      truncated = output.length > MAX_OUTPUT_CHARS;
    };
    let settled = false;
    const done = (outcome: VisibleLoginOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      resolve(outcome);
    };
    const args = ['-timeout', String(Math.ceil(req.timeoutMs / 1000)),
      ...(req.expectedPlatformUserId ? ['-expected-uid', req.expectedPlatformUserId] : []), ...(req.qrPath ? ['-qr', req.qrPath] : [])];
    const [command, ...prefix] = [...(req.wrapper ?? []), req.helperPath];
    const child = spawn(command!, [...prefix, ...args], { env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    let forceTimer: ReturnType<typeof setTimeout> | undefined;
    const kill = (signal: NodeJS.Signals) => { try { if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, signal); else child.kill(signal); } catch { /* already stopped */ } };
    const cancel = () => { kill('SIGTERM'); forceTimer ??= setTimeout(() => kill('SIGKILL'), 3000); };
    req.signal?.addEventListener('abort', cancel, { once: true });
    if (req.signal?.aborted) cancel();
    // The helper enforces its own deadline; this is only a backstop for a hung process.
    const killTimer = setTimeout(cancel, req.timeoutMs + 60_000);
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', (err) => done({ ok: false, detail: `could not start the login helper ${req.helperPath}: ${err.message}` }));
    child.on('close', (code) => {
      clearTimeout(forceTimer);
      req.signal?.removeEventListener('abort', cancel);
      if (req.signal?.aborted) done({ ok: false, detail: 'login cancelled' });
      else if (truncated) done({ ok: false, detail: 'login helper exceeded its output limit' });
      else done(parseHelperOutput(output, code));
    });
  });
