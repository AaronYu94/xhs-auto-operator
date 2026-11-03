/** Privilege-separated DM transport. Only the agent can read instance cookies. */
import { createConnection, createServer } from 'node:net';
import type { Server } from 'node:net';
import { chmod, realpath } from 'node:fs/promises';
import { dirname, basename, join, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { runDmSendHelper } from './dm-send.ts';
import type { DmSendRequest, DmSendOutcome, DmSendRunner } from './dm-send.ts';
import { runDmReadHelper, parseReaderOutput } from './dm-read.ts';
import type { DmReadRequest, DmReadOutcome, DmReadRunner } from './dm-read.ts';

const MAX_BYTES = 1024 * 1024;
const uid = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{24}$/.test(v);
const safeName = (v: string) => /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(v);
const unknownSend = (): DmSendOutcome => ({ state: 'unknown', message_id: null, peer_avatar_url: null, detail: '发送结果未知：DM agent 未返回有效回执，请勿重试' });
const unavailable = (): DmReadOutcome => ({ ok: false, status: 'UNAVAILABLE', reason: 'DM agent unavailable or invalid response' });
type Request = { request_id: string; operation: 'send' | 'read'; request: DmSendRequest | DmReadRequest };
export interface DmAgentOptions {
  socketPath: string;
  dataDir: string;
  allowedInstances: string[];
  sendHelperPath: string;
  readHelperPath: string;
  /** Test seams only: service entrypoint always uses the fixed helper runners. */
  sendRunner?: DmSendRunner;
  readRunner?: DmReadRunner;
}

async function validate(value: unknown, options: DmAgentOptions): Promise<{ envelope: Request; instance: string }> {
  if (!value || typeof value !== 'object') throw new Error('Invalid envelope');
  const e = value as Request;
  if (typeof e.request_id !== 'string' || !/^[a-f0-9-]{36}$/.test(e.request_id) || !['send', 'read'].includes(e.operation)) throw new Error('Invalid envelope');
  const r = e.request;
  if (!r || typeof r !== 'object' || typeof r.cookiesPath !== 'string' || !uid(r.senderPlatformUserId)
    || !Number.isSafeInteger(r.timeoutMs) || r.timeoutMs < 1 || r.timeoutMs > 120_000) throw new Error('Invalid request');
  const instance = basename(dirname(r.cookiesPath));
  if (!safeName(instance) || !options.allowedInstances.includes(instance) || r.cookiesPath !== join(options.dataDir, instance, 'cookies.json')
    || await realpath(r.cookiesPath) !== r.cookiesPath) throw new Error('Invalid instance');
  if (e.operation === 'send') {
    const s = r as DmSendRequest;
    const url = new URL(s.profileUrl);
    if (url.protocol !== 'https:' || url.hostname !== 'www.xiaohongshu.com' || url.port || url.username || url.password
      || !/^\/user\/profile\/[a-f0-9]{24}$/.test(url.pathname) || url.hash
      || typeof s.text !== 'string' || !s.text.trim() || [...s.text].length > 300
      || (s.dryRun !== undefined && typeof s.dryRun !== 'boolean')) throw new Error('Invalid send');
  } else {
    const r = e.request as DmReadRequest;
    if (typeof r.accountId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_:.-]{0,255}$/.test(r.accountId)
      || !Array.isArray(r.peerPlatformUserIds) || !r.peerPlatformUserIds.length || r.peerPlatformUserIds.length > 1000 || !r.peerPlatformUserIds.every(uid)
      || (r.since !== null && (typeof r.since !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(r.since) || !Number.isFinite(Date.parse(r.since))))) throw new Error('Invalid read');
  }
  return { envelope: e, instance };
}

/** Caller owns the socket directory (0750, xhsmcp:xhs). Refuses to replace existing paths. */
export async function startDmAgent(options: DmAgentOptions): Promise<Server> {
  if (![options.socketPath, options.dataDir, options.sendHelperPath, options.readHelperPath].every(isAbsolute)
    || !options.allowedInstances.length || !options.allowedInstances.every(safeName)) throw new Error('Invalid agent configuration');
  const lanes = new Map<string, Promise<void>>();
  const server = createServer((socket) => {
    let buffer = Buffer.alloc(0);
    let accepted = false;
    const idle = setTimeout(() => socket.destroy(), 5000);
    socket.on('error', () => {});
    socket.on('close', () => clearTimeout(idle));
    const respond = (id: string, result: DmSendOutcome | DmReadOutcome) => {
      if (socket.destroyed || socket.writableEnded) return;
      let frame = JSON.stringify({ request_id: id, result }) + '\n';
      if (Buffer.byteLength(frame) > MAX_BYTES) frame = JSON.stringify({ request_id: id, result: 'state' in result ? unknownSend() : unavailable() }) + '\n';
      socket.end(frame);
    };
    socket.on('data', (chunk: Buffer) => {
      if (accepted) { socket.destroy(); return; }
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length > MAX_BYTES) { socket.destroy(); return; }
      const end = buffer.indexOf(10);
      if (end < 0) return;
      accepted = true;
      clearTimeout(idle);
      if (end !== buffer.length - 1) { socket.destroy(); return; }
      const receivedAt = Date.now();
      void (async () => {
        const { envelope: e, instance } = await validate(JSON.parse(buffer.subarray(0, end).toString('utf8')), options);
        const deadline = receivedAt + e.request.timeoutMs;
        const timer = setTimeout(() => respond(e.request_id, e.operation === 'send' ? unknownSend() : unavailable()), Math.max(1, deadline - Date.now()));
        const previous = lanes.get(instance) ?? Promise.resolve();
        const current = previous.then(async () => {
          // Disconnects never cancel an active helper or release its lane early. Queued work is skipped.
          if (socket.destroyed || socket.writableEnded || Date.now() >= deadline) return;
          const timeoutMs = Math.max(1, deadline - Date.now());
          try {
            const result = e.operation === 'send'
              ? await (options.sendRunner ?? runDmSendHelper)({ ...e.request as DmSendRequest, helperPath: options.sendHelperPath, timeoutMs })
              : await (options.readRunner ?? runDmReadHelper)({ ...e.request as DmReadRequest, helperPath: options.readHelperPath, timeoutMs });
            respond(e.request_id, result);
          } catch { respond(e.request_id, e.operation === 'send' ? unknownSend() : unavailable()); }
        }).finally(() => {
          clearTimeout(timer);
          if (lanes.get(instance) === current) lanes.delete(instance);
        });
        lanes.set(instance, current);
        await current;
      })().catch(() => socket.destroy());
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.socketPath, () => { server.off('error', reject); resolve(); });
  });
  try { await chmod(options.socketPath, 0o660); } catch (error) { server.close(); throw error; }
  return server;
}

async function exchange(socketPath: string, operation: 'send' | 'read', request: DmSendRequest | DmReadRequest): Promise<unknown> {
  if (!Number.isSafeInteger(request.timeoutMs) || request.timeoutMs < 1 || request.timeoutMs > 120_000) throw new Error('Invalid timeout');
  const request_id = randomUUID();
  const frame = JSON.stringify({ request_id, operation, request }) + '\n';
  if (Buffer.byteLength(frame) > MAX_BYTES) throw new Error('Oversize request');
  return new Promise((resolve, reject) => {
    const socket = createConnection(socketPath);
    let buffer = Buffer.alloc(0);
    const timer = setTimeout(() => finish(new Error('DM agent deadline exceeded')), request.timeoutMs + 1000);
    let settled = false;
    function finish(error?: Error, result?: unknown) {
      if (settled) return;
      settled = true; clearTimeout(timer); socket.destroy();
      if (error) reject(error); else resolve(result);
    }
    socket.on('connect', () => socket.write(frame));
    socket.on('error', () => finish(new Error('DM agent connection failed')));
    socket.on('close', () => finish(new Error('DM agent disconnected')));
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length > MAX_BYTES) { finish(new Error('Oversize response')); return; }
      const end = buffer.indexOf(10);
      if (end < 0) return;
      try {
        const envelope = JSON.parse(buffer.subarray(0, end).toString('utf8'));
        if (end !== buffer.length - 1 || envelope.request_id !== request_id) throw new Error('Invalid response');
        finish(undefined, envelope.result);
      } catch { finish(new Error('Invalid response')); }
    });
  });
}

/** No retries, even when the connection fails before a response. */
export async function runDmSendViaAgent(socketPath: string, request: DmSendRequest): Promise<DmSendOutcome> {
  try {
    const r = await exchange(socketPath, 'send', request) as DmSendOutcome;
    if (!r || !['sent', 'failed', 'unknown', 'dry_run'].includes(r.state) || typeof r.detail !== 'string'
      || (r.peer_avatar_url !== null && typeof r.peer_avatar_url !== 'string')
      || (r.state === 'sent' ? typeof r.message_id !== 'string' || !r.message_id.trim() : r.message_id !== null)) return unknownSend();
    return r;
  } catch { return unknownSend(); }
}
export async function runDmReadViaAgent(socketPath: string, request: DmReadRequest): Promise<DmReadOutcome> {
  try {
    const r = await exchange(socketPath, 'read', request) as DmReadOutcome;
    if (!r || typeof r.ok !== 'boolean') return unavailable();
    if (!r.ok) return parseReaderOutput(JSON.stringify({ version: 1, status: r.status === 'REQUIRES_AUTH' ? 'requires_auth' : r.status === 'UNAVAILABLE' ? 'unavailable' : '', account_id: request.accountId, sender_user_id: request.senderPlatformUserId, reason: r.reason, coverage: r.coverage }), 0, request.accountId, request.senderPlatformUserId);
    if (r.senderPlatformUserId !== request.senderPlatformUserId || !Array.isArray(r.messages)
      || r.messages.some(m => !m || m.account_id !== request.accountId || !request.peerPlatformUserIds.includes(m.from_user_id))) return unavailable();
    return parseReaderOutput(JSON.stringify({ version: 1, status: 'ok', account_id: request.accountId, sender_user_id: r.senderPlatformUserId, messages: r.messages, coverage: r.coverage }), 0, request.accountId, request.senderPlatformUserId);
  } catch { return unavailable(); }
}
