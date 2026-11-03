/** Bounded, identity-verified inbox helper protocol. */
import { connectorTimeoutArg } from './connector-timeout.ts';
import { spawn } from 'node:child_process';
import type { XhsInboundMessage, XhsInboxCoverage } from './types.ts';

export interface DmReadRequest {
  helperPath: string;
  cookiesPath: string;
  /** Configured account label (may be synthetic), never the internal database id. */
  accountId: string;
  /** Fresh own-session platform UID; helper must recheck it and return sender_user_id. */
  senderPlatformUserId: string;
  /** Known customer seeds; authenticated browser discovery may add independently verified peers. */
  peerPlatformUserIds: string[];
  /** Active business conversations, a validated subset of known seeds. */
  priorityPeerPlatformUserIds?: string[];
  /** Per-seed replay floors for a rotating known scope; null requests full verified replay for that seed. */
  seedReplaySince?: Record<string, string | null>;
  since: string | null;
  timeoutMs: number;
}
export type DmReadOutcome = ({ ok: true; senderPlatformUserId: string; messages: XhsInboundMessage[] } | { ok: false; status: 'UNAVAILABLE' | 'REQUIRES_AUTH'; reason: string }) & { coverage?: XhsInboxCoverage };
export type DmReadRunner = (request: DmReadRequest) => Promise<DmReadOutcome>;
export const DEFAULT_DM_READ_TIMEOUT_MS = 120_000;
export const MAX_DM_READ_SEEDS = 1000;
export const DM_READ_WINDOW_LANE_SIZE = 3;
export const INBOX_REPLAY_OVERLAP_MS = 5 * 60_000;
const MAX_OUTPUT_BYTES = 1024 * 1024;
const MAX_PATH_BYTES = 4096;
const failed = (reason: string): DmReadOutcome => ({ ok: false, status: 'UNAVAILABLE', reason });
export const inboxUid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value);
const pathArg = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && !value.includes('\0') && Buffer.byteLength(value) <= MAX_PATH_BYTES;
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_:.-]{0,255}$/.test(value);
const timestamp = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms > 0 && new Date(ms).toISOString() === value.replace(/(?<=:\d{2})Z$/, '.000Z');
};

/** Validate the raw count before deduplication, so duplicate input cannot inflate either transport. */
export function normalizeDmReadRequest(req: DmReadRequest): DmReadRequest | null {
  if (!Array.isArray(req.peerPlatformUserIds) || req.peerPlatformUserIds.length > MAX_DM_READ_SEEDS
    || !pathArg(req.helperPath) || !pathArg(req.cookiesPath)
    || !inboxUid(req.senderPlatformUserId) || !Number.isSafeInteger(req.timeoutMs) || req.timeoutMs < 1 || req.timeoutMs > 2_147_483_647
    || !id(req.accountId) || (req.since !== null && !timestamp(req.since))) return null;
  const priority = req.priorityPeerPlatformUserIds ?? [];
  if (req.priorityPeerPlatformUserIds !== undefined && (!Array.isArray(req.priorityPeerPlatformUserIds) || priority.length > MAX_DM_READ_SEEDS)) return null;
  const peers = new Set<string>();
  for (const peer of req.peerPlatformUserIds) {
    if (!inboxUid(peer) || peer === req.senderPlatformUserId) return null;
    peers.add(peer);
  }
  const active = new Set<string>();
  for (const peer of priority) {
    if (!inboxUid(peer) || !peers.has(peer)) return null;
    active.add(peer);
  }
  const floors = req.seedReplaySince;
  if (floors !== undefined && (!floors || typeof floors !== 'object' || Array.isArray(floors)
    || !peers.size || active.size > DM_READ_WINDOW_LANE_SIZE || peers.size - active.size > DM_READ_WINDOW_LANE_SIZE
    || Object.keys(floors).length !== peers.size
    || [...peers].some(peer => !Object.hasOwn(floors, peer) || (floors[peer] !== null && !timestamp(floors[peer]))))) return null;
  return {
    helperPath: req.helperPath, cookiesPath: req.cookiesPath, accountId: req.accountId,
    senderPlatformUserId: req.senderPlatformUserId, timeoutMs: req.timeoutMs, since: req.since,
    peerPlatformUserIds: [...peers], priorityPeerPlatformUserIds: [...active],
    ...(floors ? { seedReplaySince: { ...floors } } : {}),
  };
}
/** Stdout is exactly one complete JSON result. Stderr never supplies evidence. */
export function parseReaderOutput(output: string, exitCode: number | null, accountId: string, senderPlatformUserId: string): DmReadOutcome {
  if (exitCode !== 0 || Buffer.byteLength(output) > MAX_OUTPUT_BYTES) return failed('Inbox reader exited unsuccessfully or exceeded its output limit');
  let result: unknown;
  try { result = JSON.parse(output); } catch { return failed('Inbox reader returned invalid JSON'); }
  if (!result || typeof result !== 'object' || Array.isArray(result)) return failed('Inbox reader returned an invalid envelope');
  const r = result as Record<string, unknown>;
  if (r.version !== 1 || !id(accountId) || r.account_id !== accountId || !/^[a-f0-9]{24}$/.test(senderPlatformUserId) || r.sender_user_id !== senderPlatformUserId) return failed('Inbox reader protocol or account identity mismatch');
  const coverage = r.coverage as XhsInboxCoverage | undefined;
  if (coverage && (!Array.isArray(coverage.requested_peer_ids) || !Array.isArray(coverage.checked_peer_ids) || !Array.isArray(coverage.failed_peer_ids)
    || (coverage.discovery !== undefined && coverage.discovery !== 'known_peers_only' && coverage.discovery !== 'partial_conversation_list')
    || !timestamp(coverage.checked_at) || [...coverage.requested_peer_ids, ...coverage.checked_peer_ids, ...coverage.failed_peer_ids].some(p => !inboxUid(p))
    || new Set(coverage.requested_peer_ids).size !== coverage.requested_peer_ids.length
    || new Set([...coverage.checked_peer_ids, ...coverage.failed_peer_ids]).size !== coverage.checked_peer_ids.length + coverage.failed_peer_ids.length
    || [...coverage.checked_peer_ids, ...coverage.failed_peer_ids].some(p => !coverage.requested_peer_ids.includes(p))
    || (r.status !== 'ok' && coverage.checked_peer_ids.length > 0))) return failed('Inbox reader returned invalid coverage');
  if (coverage?.discovery === 'partial_conversation_list') {
    const evidence = coverage.discovery_evidence;
    if (!evidence || evidence.sender_user_id !== senderPlatformUserId || evidence.source !== 'browser_conversation_list'
      || !['unverified', 'unavailable', 'empty', 'partial'].includes(evidence.stranger_folder)
      || !timestamp(evidence.checked_at) || Date.parse(evidence.checked_at) > Date.parse(coverage.checked_at)
      || !Array.isArray(evidence.peer_ids) || evidence.peer_ids.length > 5000 || new Set(evidence.peer_ids).size !== evidence.peer_ids.length
      || evidence.peer_ids.some(peer => !inboxUid(peer) || peer === senderPlatformUserId || !coverage.requested_peer_ids.includes(peer))) {
      return failed('Inbox reader returned invalid discovery evidence');
    }
    const folderPeers = evidence.stranger_peer_ids;
    const candidates = new Set(evidence.peer_ids);
    if (evidence.stranger_folder === 'unverified' ? folderPeers !== undefined
      : !Array.isArray(folderPeers) || folderPeers.length > candidates.size
        || new Set(folderPeers).size !== folderPeers.length || folderPeers.some(peer => !candidates.has(peer))) {
      return failed('Inbox reader returned invalid stranger folder evidence');
    }
  } else if (coverage?.discovery_evidence !== undefined) return failed('Inbox reader returned unexpected discovery evidence');
  if (coverage?.peer_checked_at !== undefined) {
    const times = coverage.peer_checked_at;
    if (!times || typeof times !== 'object' || Array.isArray(times)
      || Object.keys(times).length !== coverage.checked_peer_ids.length
      || coverage.checked_peer_ids.some(peer => !Object.hasOwn(times, peer) || !timestamp(times[peer]) || Date.parse(times[peer]) > Date.parse(coverage.checked_at))) {
      return failed('Inbox reader returned invalid peer completion times');
    }
  }
  if (r.status === 'requires_auth' || r.status === 'unavailable') {
    if (typeof r.reason !== 'string' || !r.reason.trim() || 'messages' in r) return failed('Inbox reader returned an invalid failure');
    return { ok: false, status: r.status === 'requires_auth' ? 'REQUIRES_AUTH' : 'UNAVAILABLE', reason: r.reason.slice(0, 300), ...(coverage ? { coverage } : {}) };
  }
  if (r.status !== 'ok' || !Array.isArray(r.messages) || 'reason' in r) return failed('Inbox reader returned an invalid status');
  const seen = new Set<string>();
  const sequences = new Set<string>();
  for (const value of r.messages) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return failed('Inbox reader returned an invalid message');
    const m = value as Record<string, unknown>;
    if (!id(m.provider_message_id) || !id(m.from_user_id) || m.account_id !== accountId || !timestamp(m.sent_at)
      || typeof m.content !== 'string' || !m.content.trim() || (m.from_nickname !== null && typeof m.from_nickname !== 'string')
      || (m.timestamp_source !== undefined && m.timestamp_source !== 'platform' && m.timestamp_source !== 'observed')
      || (m.provider_sequence !== undefined && (typeof m.provider_sequence !== 'string' || !/^[1-9][0-9]{0,18}$/.test(m.provider_sequence) || BigInt(m.provider_sequence) > 9223372036854775807n))
      || (m.observed_at !== undefined && !timestamp(m.observed_at))
      || (m.history_baseline !== undefined && typeof m.history_baseline !== 'boolean')
      || (m.history_after !== undefined && (!timestamp(m.history_after) || !timestamp(m.observed_at) || Date.parse(m.history_after) > Date.parse(m.observed_at)))
      || (coverage?.discovery === 'partial_conversation_list' && m.timestamp_source === 'observed' && m.history_baseline === false && !timestamp(m.history_after))
      || (m.timestamp_source === 'platform' && m.observed_at !== undefined && Date.parse(m.sent_at as string) > Date.parse(m.observed_at as string))
      || (coverage?.discovery === 'partial_conversation_list' && (typeof m.history_baseline !== 'boolean' || !['observed', 'platform'].includes(m.timestamp_source as string) || !m.provider_sequence || !m.observed_at))
      || (coverage && m.timestamp_source === 'observed' && (!m.provider_sequence || !m.observed_at))
      || (m.provider_sequence !== undefined && sequences.has(`${m.from_user_id}:${m.provider_sequence}`))
      || seen.has(m.provider_message_id)) return failed('Inbox reader returned invalid or duplicate message evidence');
    seen.add(m.provider_message_id);
    if (m.provider_sequence) sequences.add(`${m.from_user_id}:${m.provider_sequence}`);
  }
  return { ok: true, senderPlatformUserId, messages: r.messages as XhsInboundMessage[], ...(coverage ? { coverage } : {}) };
}

/** Bounded wall-clock deadline, including children holding inherited stdout open. Never throws. */
export const runDmReadHelper: DmReadRunner = (request) => new Promise((resolve) => {
  const req = normalizeDmReadRequest(request);
  if (!req) { resolve(failed('Invalid inbox reader request or priority scope')); return; }
  const env: NodeJS.ProcessEnv = { ...process.env, COOKIES_PATH: req.cookiesPath, XHS_ACCOUNT_ID: req.accountId };
  delete env.XHS_PROXY; delete env.XHS_FP_SEED;
  const args = ['-account-id', req.accountId, '-sender-uid', req.senderPlatformUserId, '-timeout', connectorTimeoutArg(req.timeoutMs)];
  for (const peer of req.peerPlatformUserIds) args.push('-peer-uid', peer);
  for (const peer of req.priorityPeerPlatformUserIds ?? []) args.push('-priority-peer-uid', peer);
  for (const [peer, since] of Object.entries(req.seedReplaySince ?? {})) args.push('-seed-replay-since', `${peer}=${since ?? ''}`);
  if (req.since !== null) args.push('-since', req.since);
  let settled = false;
  let output = '';
  let bytes = 0;
  const processGroup = process.platform !== 'win32';
  const child = spawn(req.helperPath, args, { env, detached: processGroup, stdio: ['ignore', 'pipe', 'pipe'] });
  const done = (outcome: DmReadOutcome) => {
    if (settled) return;
    settled = true; clearTimeout(timer);
    child.stdout.destroy(); child.stderr.destroy();
    resolve(outcome);
  };
  const stop = (reason: string) => {
    // Request group termination; the durable connector lease still prevents overlap
    // if cleanup is uncertain or any browser survives this process.
    try {
      if (processGroup && child.pid) process.kill(-child.pid, 'SIGKILL');
      else child.kill('SIGKILL');
    } catch { /* The process may have already exited. */ }
    done(failed(reason));
  };
  const timer = setTimeout(() => stop('Inbox reader deadline exceeded'), req.timeoutMs);
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    bytes += Buffer.byteLength(chunk);
    if (bytes > MAX_OUTPUT_BYTES) stop('Inbox reader output limit exceeded');
    else output += chunk;
  });
  child.stderr.on('data', (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes > MAX_OUTPUT_BYTES) stop('Inbox reader output limit exceeded');
  });
  child.on('error', () => done(failed('Unable to start inbox reader')));
  child.on('close', (code) => {
    const outcome = parseReaderOutput(output, code, req.accountId, req.senderPlatformUserId);
    done(validateReaderScope(outcome, req.peerPlatformUserIds, req.senderPlatformUserId));
  });
});

/** Both local-process and privileged-agent callers bind extra peers to discovery evidence. */
export function validateReaderScope(outcome: DmReadOutcome, knownPeers: string[], sender: string): DmReadOutcome {
  const evidence = outcome.coverage?.discovery === 'partial_conversation_list' ? outcome.coverage.discovery_evidence : undefined;
  if (outcome.coverage?.discovery === 'partial_conversation_list' && (!evidence || evidence.sender_user_id !== sender)) return failed('Inbox discovery account mismatch');
  const allowed = new Set([...knownPeers, ...(evidence?.peer_ids ?? [])]);
  if (outcome.coverage && (outcome.coverage.requested_peer_ids.length !== allowed.size || outcome.coverage.requested_peer_ids.some(peer => !allowed.has(peer)))
    || outcome.ok && outcome.messages.some(message => !allowed.has(message.from_user_id) || message.from_user_id === sender)) {
    return failed('Inbox reader returned a peer outside the requested customer scope');
  }
  return outcome;
}
