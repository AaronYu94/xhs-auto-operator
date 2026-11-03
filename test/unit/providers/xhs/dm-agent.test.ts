import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, realpath, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, createConnection } from 'node:net';
import { startDmAgent, runDmSendViaAgent, runDmReadViaAgent } from '../../../../src/providers/xhs/dm-agent.ts';
import type { DmAgentOptions } from '../../../../src/providers/xhs/dm-agent.ts';
import type { DmSendRequest } from '../../../../src/providers/xhs/dm-send.ts';
import { MAX_DM_READ_SEEDS } from '../../../../src/providers/xhs/dm-read.ts';
const sender = 'a'.repeat(24);
const peer = 'b'.repeat(24);
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function setup(t: import('node:test').TestContext, runners: Partial<DmAgentOptions> = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dm-')));
  for (const instance of ['one', 'two', 'forbidden']) {
    await mkdir(join(root, instance));
    await writeFile(join(root, instance, 'cookies.json'), '[]');
  }
  const socketPath = join(root, 'agent.sock');
  const server = await startDmAgent({ socketPath, dataDir: root, allowedInstances: ['one', 'two'], sendHelperPath: '/fixed/send', readHelperPath: '/fixed/read', ...runners });
  t.after(async () => { await new Promise<void>(resolve => server.close(() => resolve())); await rm(root, { recursive: true, force: true }); });
  const req: DmSendRequest = { helperPath: '/attacker/helper', cookiesPath: join(root, 'one', 'cookies.json'), senderPlatformUserId: sender, profileUrl: `https://www.xiaohongshu.com/user/profile/${peer}`, text: 'hello', timeoutMs: 500 };
  return { root, socketPath, req };
}
test('agent overrides client helper path and restricts cookie/profile/sender inputs', async t => {
  let calls = 0;
  const { root, socketPath, req } = await setup(t, { sendRunner: async r => {
    calls++; assert.equal(r.helperPath, '/fixed/send');
    return { state: 'sent', message_id: 'receipt', peer_avatar_url: null, detail: 'verified' };
  } });
  assert.equal((await stat(socketPath)).mode & 0o777, 0o660);
  assert.equal((await runDmSendViaAgent(socketPath, req)).state, 'sent');
  for (const changes of [
    { cookiesPath: join(root, 'forbidden', 'cookies.json') },
    { cookiesPath: root + '/one/../one/cookies.json' },
    { profileUrl: `https://evil.example/user/profile/${peer}` },
    { profileUrl: `https://www.xiaohongshu.com/user/profile/not-a-uid` },
    { senderPlatformUserId: 'bad' }, { timeoutMs: 120001 }, { text: 'x'.repeat(301) },
  ]) assert.equal((await runDmSendViaAgent(socketPath, { ...req, ...changes })).state, 'unknown');
  await rm(req.cookiesPath); await symlink(join(root, 'two', 'cookies.json'), req.cookiesPath);
  assert.equal((await runDmSendViaAgent(socketPath, req)).state, 'unknown');
  assert.equal(calls, 1);
});
test('same-instance lanes serialize, other instances run independently', async t => {
  let active = 0; let maxActive = 0; const activePaths = new Set<string>();
  const { root, socketPath, req } = await setup(t, { sendRunner: async r => {
    assert.ok(!activePaths.has(r.cookiesPath)); activePaths.add(r.cookiesPath);
    active++; maxActive = Math.max(maxActive, active);
    await sleep(30); active--; activePaths.delete(r.cookiesPath);
    return { state: 'dry_run', message_id: null, peer_avatar_url: null, detail: 'ready' };
  } });
  const results = await Promise.all([runDmSendViaAgent(socketPath, req), runDmSendViaAgent(socketPath, req), runDmSendViaAgent(socketPath, { ...req, cookiesPath: join(root, 'two', 'cookies.json') })]);
  assert.ok(results.every(r => r.state === 'dry_run')); assert.equal(maxActive, 2);
});
test('expired queued send never runs; active operation retains lane beyond client deadline', async t => {
  let calls = 0;
  const { socketPath, req } = await setup(t, { sendRunner: async () => {
    calls++; await sleep(100);
    return { state: 'sent', message_id: 'late', peer_avatar_url: null, detail: 'late' };
  } });
  const first = runDmSendViaAgent(socketPath, { ...req, timeoutMs: 20 });
  await sleep(5);
  const second = runDmSendViaAgent(socketPath, { ...req, timeoutMs: 30 });
  assert.equal((await first).state, 'unknown'); assert.equal((await second).state, 'unknown');
  await sleep(110); assert.equal(calls, 1);
});
test('read validates sender and peer response scope', async t => {
  const { socketPath, req } = await setup(t, { readRunner: async r => {
    assert.equal(r.helperPath, '/fixed/read');
    return { ok: true, senderPlatformUserId: sender, messages: [{ provider_message_id: 'msg', account_id: r.accountId, from_user_id: 'c'.repeat(24), from_nickname: null, content: 'reply', sent_at: '2026-11-02T00:00:00Z' }] };
  } });
  const read = { helperPath: req.helperPath, cookiesPath: req.cookiesPath, senderPlatformUserId: sender, accountId: 'own', peerPlatformUserIds: [peer], since: null, timeoutMs: 500 };
  assert.equal((await runDmReadViaAgent(socketPath, read)).ok, false);
  assert.equal((await runDmReadViaAgent(socketPath, { ...read, peerPlatformUserIds: ['invalid'] })).ok, false);
});
test('oversize requests close without execution', async t => {
  let calls = 0;
  const { socketPath } = await setup(t, { sendRunner: async () => { calls++; throw new Error('unexpected'); } });
  await new Promise<void>(resolve => {
    const socket = createConnection(socketPath, () => socket.write('x'.repeat(1024 * 1024 + 1)));
    socket.on('error', () => {}); socket.on('close', () => resolve());
  });
  assert.equal(calls, 0);
});
test('disconnect and mismatched request IDs never establish delivery', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dm-')));
  const path = join(root, 'fake.sock');
  let mode = 'disconnect';
  const server = createServer(socket => socket.on('data', () => {
    if (mode === 'disconnect') socket.destroy();
    else socket.end(JSON.stringify({ request_id: 'wrong', result: { state: 'sent', message_id: 'fake', detail: 'fake', peer_avatar_url: null } }) + '\n');
  }));
  await new Promise<void>(resolve => server.listen(path, resolve));
  t.after(async () => { await new Promise<void>(resolve => server.close(() => resolve())); await rm(root, { recursive: true, force: true }); });
  const req = { helperPath: '/x', cookiesPath: '/x', senderPlatformUserId: sender, profileUrl: 'https://x', text: 'hi', timeoutMs: 100 };
  assert.equal((await runDmSendViaAgent(path, req)).state, 'unknown');
  mode = 'mismatch'; assert.equal((await runDmSendViaAgent(path, req)).state, 'unknown');
});

test('agent accepts empty seeds and retains validated folder discovery and history baseline', async t => {
  const at = '2026-11-02T00:00:00.000Z';
  const { socketPath, req } = await setup(t, { readRunner: async r => {
    assert.deepEqual(r.peerPlatformUserIds, []);
    return { ok: true, senderPlatformUserId: sender, messages: [{ provider_message_id: 'stranger', account_id: r.accountId, from_user_id: peer, from_nickname: null, content: 'fixture', sent_at: at,
      timestamp_source: 'observed', observed_at: at, provider_sequence: '5', history_baseline: true }], coverage: {
      discovery: 'partial_conversation_list', requested_peer_ids: [peer], checked_peer_ids: [peer], failed_peer_ids: [], checked_at: at,
      discovery_evidence: { sender_user_id: sender, peer_ids: [peer], source: 'browser_conversation_list', checked_at: at, stranger_folder: 'partial', stranger_peer_ids: [peer] },
    } };
  } });
  const result = await runDmReadViaAgent(socketPath, { ...req, accountId: 'one', peerPlatformUserIds: [], since: null });
  assert.ok(result.ok && result.messages[0].history_baseline === true);
  assert.equal(result.coverage?.discovery, 'partial_conversation_list');
  assert.deepEqual(result.coverage?.discovery_evidence?.stranger_peer_ids, [peer]);
});

test('agent carries active priority seeds and rejects priorities outside known scope', async t => {
  let calls = 0;
  const { socketPath, req } = await setup(t, { readRunner: async r => {
    calls++; assert.deepEqual(r.priorityPeerPlatformUserIds, [peer]);
    return { ok: true, senderPlatformUserId: sender, messages: [] };
  } });
  const read = { ...req, accountId: 'one', peerPlatformUserIds: [peer, peer], priorityPeerPlatformUserIds: [peer, peer], since: null };
  assert.equal((await runDmReadViaAgent(socketPath, read)).ok, true);
  assert.equal((await runDmReadViaAgent(socketPath, { ...read, priorityPeerPlatformUserIds: ['d'.repeat(24)] })).ok, false);
  // Raw clients cannot bypass the same pre-dedup count checks at the server.
  for (const request of [
    { ...read, peerPlatformUserIds: Array<string>(MAX_DM_READ_SEEDS + 1).fill(peer) },
    { ...read, priorityPeerPlatformUserIds: Array<string>(MAX_DM_READ_SEEDS + 1).fill(peer) },
    { ...read, priorityPeerPlatformUserIds: ['d'.repeat(24)] },
  ]) {
    const response = await new Promise<string>(resolve => {
      const socket = createConnection(socketPath, () => socket.write(JSON.stringify({
        request_id: 'c'.repeat(36), operation: 'read', request,
      }) + '\n'));
      let received = '';
      socket.on('data', chunk => { received += chunk; });
      socket.on('error', () => {});
      socket.on('close', () => resolve(received));
    });
    assert.equal(response, '');
  }
  assert.equal(calls, 1);
});
