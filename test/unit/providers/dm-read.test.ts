import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_DM_READ_SEEDS, parseReaderOutput, runDmReadHelper, validateReaderScope } from '../../../src/providers/xhs/dm-read.ts';
import { xhsProviderConfigFromEnv } from '../../../src/providers/xhs/index.ts';
const sender = '687f3220000000001d00a4e4';
const peer = '5a5ad21f4eacab4fe4b19852';
const account = 'platform-account';
const message = { provider_message_id: '12345678', account_id: account, from_user_id: peer, from_nickname: null, content: '你好', sent_at: '2026-11-02T12:00:00.000Z' };
const payload = (messages: unknown[] = [message]) => JSON.stringify({ version: 1, account_id: account, sender_user_id: sender, status: 'ok', messages });
test('reader only accepts complete v1 account-bound JSON and valid platform evidence', () => {
  assert.deepEqual(parseReaderOutput(payload(), 0, account, sender), { ok: true, senderPlatformUserId: sender, messages: [message] });
  assert.deepEqual(parseReaderOutput(payload([]), 0, account, sender), { ok: true, senderPlatformUserId: sender, messages: [] });
  for (const raw of ['', 'debug\n' + payload(), payload() + payload(), '{}', payload([message, message]), payload([{ ...message, account_id: 'other' }]), payload([{ ...message, provider_message_id: '' }]), payload([{ ...message, from_user_id: 'bad id' }]), payload([{ ...message, sent_at: 'yesterday' }]), payload([{ ...message, sent_at: '2026-02-30T12:00:00.000Z' }]), payload([{ ...message, content: '' }])]) assert.equal(parseReaderOutput(raw, 0, account, sender).ok, false, raw);
  for (const actual of [undefined, 'synthetic', 'aaaaaaaaaaaaaaaaaaaaaaaa']) {
    const envelope = { ...JSON.parse(payload()), sender_user_id: actual };
    assert.equal(parseReaderOutput(JSON.stringify(envelope), 0, account, sender).ok, false);
  }
  assert.equal(parseReaderOutput(payload(), 1, account, sender).ok, false);
  assert.equal(parseReaderOutput(payload(), 0, 'other', sender).ok, false);
  assert.equal(parseReaderOutput(' '.repeat(1024 * 1024 + 1), 0, account, sender).ok, false);
  assert.deepEqual(parseReaderOutput(JSON.stringify({ version: 1, account_id: account, sender_user_id: sender, status: 'requires_auth', reason: 'login required' }), 0, account, sender), { ok: false, status: 'REQUIRES_AUTH', reason: 'login required' });
});
test('reader disabled by default and configured independently of sender', () => {
  const base = { XHS_PROVIDER: 'mcp' };
  const cfg = xhsProviderConfigFromEnv(base);
  assert.ok(cfg.kind === 'mcp'); assert.equal(cfg.mcp.dm_reader, undefined);
  const enabled = xhsProviderConfigFromEnv({ ...base, XHS_DM_READER: '/bin/reader', XHS_MCP_DATA_DIR: '/data' });
  assert.ok(enabled.kind === 'mcp'); assert.equal(enabled.mcp.dm_reader?.helper_path, '/bin/reader'); assert.equal(enabled.mcp.dm_sender, undefined);
});
test('missing process fails explicitly', async () => {
  const result = await runDmReadHelper({ helperPath: '/missing-reader', cookiesPath: '/cookies', accountId: account, senderPlatformUserId: sender, peerPlatformUserIds: [peer, peer], since: null, timeoutMs: 50 });
  assert.equal(result.ok, false);
});

test('process runner rejects oversize stdout, failure exit and uncooperative timeout', async () => {
  const { mkdtempSync, writeFileSync, chmodSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'dm-reader-test-'));
  try {
    for (const [name, source, timeoutMs] of [
      ['outside-scope', `console.log(${JSON.stringify(payload([{ ...message, from_user_id: 'aaaaaaaaaaaaaaaaaaaaaaaa' }]))});`, 2000],
      ['oversize', 'process.stdout.write("x".repeat(2 * 1024 * 1024));', 2000],
      ['exit', `console.log(${JSON.stringify(payload([]))}); process.exitCode = 1;`, 2000],
      ['timeout', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);', 50],
      ['stderr', `process.stderr.write(${JSON.stringify(payload([]))});`, 2000],
    ] as const) {
      const helperPath = join(dir, name);
      writeFileSync(helperPath, `#!${process.execPath}\n${source}\n`); chmodSync(helperPath, 0o755);
      const result = await runDmReadHelper({ helperPath, cookiesPath: '/cookies', accountId: account, senderPlatformUserId: sender, peerPlatformUserIds: [peer, peer], since: null, timeoutMs });
      assert.equal(result.ok, false, name);
    }
    const helperPath = join(dir, 'valid');
    writeFileSync(helperPath, `#!${process.execPath}\nif(process.argv[process.argv.indexOf("-sender-uid")+1]!==${JSON.stringify(sender)})process.exit(2);if(process.argv.filter(x=>x==="-peer-uid").length!==1||process.argv[process.argv.indexOf("-peer-uid")+1]!==${JSON.stringify(peer)})process.exit(3);console.log(${JSON.stringify(payload([]))});\n`); chmodSync(helperPath, 0o755);
    assert.deepEqual(await runDmReadHelper({ helperPath, cookiesPath: '/cookies', accountId: account, senderPlatformUserId: sender, peerPlatformUserIds: [peer, peer], since: null, timeoutMs: 2000 }), { ok: true, senderPlatformUserId: sender, messages: [] });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('reader validates timestamp provenance without inventing platform timestamps', () => {
  for (const timestamp_source of ['platform', 'observed']) {
    assert.equal(parseReaderOutput(payload([{ ...message, timestamp_source }]), 0, account, sender).ok, true);
  }
  for (const timestamp_source of ['', 'guessed', null, 1]) {
    assert.equal(parseReaderOutput(payload([{ ...message, timestamp_source }]), 0, account, sender).ok, false);
  }
});

test('reader refuses invalid scope before starting its helper', async () => {
  const repeated = Array<string>(MAX_DM_READ_SEEDS + 1).fill(peer);
  for (const changes of [
    { peerPlatformUserIds: ['synthetic'] }, { peerPlatformUserIds: [peer, 'invalid'] },
    { peerPlatformUserIds: repeated }, { priorityPeerPlatformUserIds: repeated },
    { priorityPeerPlatformUserIds: ['c'.repeat(24)] },
    { cookiesPath: '/' + 'x'.repeat(4096) },
    { seedReplaySince: { ['c'.repeat(24)]: null } },
    { seedReplaySince: { [peer]: 'invalid' } },
  ]) {
    const result = await runDmReadHelper({ helperPath: '/missing', cookiesPath: '/cookies', accountId: account, senderPlatformUserId: sender, peerPlatformUserIds: [peer], since: null, timeoutMs: 50, ...changes });
    assert.ok(!result.ok && /Invalid/.test(result.reason));
  }
});

test('reader preserves validated peer coverage and decimal sequence without numeric rounding', () => {
  const coverage = { requested_peer_ids: [peer], checked_peer_ids: [peer], failed_peer_ids: [], checked_at: message.sent_at };
  const envelope = { ...JSON.parse(payload([{ ...message, timestamp_source: 'observed', provider_sequence: '9223372036854775807', observed_at: message.sent_at }])), coverage };
  const result = parseReaderOutput(JSON.stringify(envelope), 0, account, sender);
  assert.ok(result.ok);
  assert.deepEqual(result.coverage, coverage);
  assert.equal(result.messages[0].provider_sequence, '9223372036854775807');
  for (const bad of [null, {}, { ...coverage, checked_peer_ids: [sender] }, { ...coverage, failed_peer_ids: [peer] }, { ...coverage, checked_at: 'invalid' }]) {
    if (bad === null) continue;
    assert.equal(parseReaderOutput(JSON.stringify({ ...envelope, coverage: bad }), 0, account, sender).ok, false);
  }
  for (const provider_sequence of ['0','-1','1.5','9223372036854775808',12]) {
    assert.equal(parseReaderOutput(payload([{ ...message, provider_sequence }]), 0, account, sender).ok, false);
  }
  const failure = parseReaderOutput(JSON.stringify({ version: 1, account_id: account, sender_user_id: sender, status: 'unavailable', reason: 'peer unavailable', coverage: { ...coverage, checked_peer_ids: [], failed_peer_ids: [peer] } }), 0, account, sender);
  assert.ok(!failure.ok);
  assert.deepEqual(failure.coverage?.failed_peer_ids, [peer]);
});

test('known peer batch preserves separate completion times and never claims complete discovery', () => {
  const second = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const coverage = { discovery: 'known_peers_only', requested_peer_ids: [peer, second], checked_peer_ids: [peer], failed_peer_ids: [second],
    checked_at: '2026-11-02T12:00:15.000Z', peer_checked_at: { [peer]: message.sent_at } };
  const envelope = { ...JSON.parse(payload([])), coverage };
  assert.deepEqual(parseReaderOutput(JSON.stringify(envelope), 0, account, sender).coverage, coverage);
  for (const change of [{ discovery: 'complete' }, { peer_checked_at: { [second]: message.sent_at } },
    { peer_checked_at: { [peer]: '2026-11-02T12:00:16.000Z' } }]) {
    assert.equal(parseReaderOutput(JSON.stringify({ ...envelope, coverage: { ...coverage, ...change } }), 0, account, sender).ok, false);
  }
});

test('partial discovery binds unknown peers and baseline evidence without granting folder completion', () => {
  const discovered = 'c'.repeat(24);
  const evidence = { sender_user_id: sender, peer_ids: [discovered], source: 'browser_conversation_list', checked_at: message.sent_at, stranger_folder: 'unverified' };
  const coverage = { discovery: 'partial_conversation_list', discovery_evidence: evidence, requested_peer_ids: [peer, discovered], checked_peer_ids: [discovered], failed_peer_ids: [], checked_at: message.sent_at };
  const data = { ...JSON.parse(payload([{ ...message, from_user_id: discovered, timestamp_source: 'observed', provider_sequence: '1', observed_at: message.sent_at, history_baseline: true }])), coverage };
  const parsed = parseReaderOutput(JSON.stringify(data), 0, account, sender);
  assert.ok(parsed.ok);
  assert.deepEqual(validateReaderScope(parsed, [peer], sender), parsed);
  assert.equal(validateReaderScope(parsed, [], sender).ok, false, 'undeclared extra requested peers rejected');
  for (const bad of [undefined, { ...evidence, sender_user_id: discovered }, { ...evidence, peer_ids: [sender] }, { ...evidence, peer_ids: [discovered, discovered] }, { ...evidence, source: 'guessed' }, { ...evidence, stranger_folder: 'complete' }]) {
    assert.equal(parseReaderOutput(JSON.stringify({ ...data, coverage: { ...coverage, discovery_evidence: bad } }), 0, account, sender).ok, false);
  }
  for (const history_baseline of [undefined, 'false', null]) {
    assert.equal(parseReaderOutput(JSON.stringify({ ...data, messages: [{ ...data.messages[0], history_baseline }] }), 0, account, sender).ok, false);
  }
  const forged = { ...parsed, messages: [{ ...message, from_user_id: 'd'.repeat(24) }] };
  assert.equal(validateReaderScope(forged, [peer], sender).ok, false);
});

test('priority seeds must stay inside known scope before helper execution', async () => {
  const result = await runDmReadHelper({ helperPath: '/missing', cookiesPath: '/cookies', accountId: account, senderPlatformUserId: sender,
    peerPlatformUserIds: [peer], priorityPeerPlatformUserIds: ['d'.repeat(24)], since: null, timeoutMs: 100 });
  assert.ok(!result.ok && /priority/.test(result.reason));
});

test('folder provenance stays within account-bound discovery scope in every reported folder state', () => {
  const discovered = 'c'.repeat(24);
  const evidence = { sender_user_id: sender, peer_ids: [discovered], source: 'browser_conversation_list',
    checked_at: message.sent_at, stranger_folder: 'partial', stranger_peer_ids: [discovered] };
  const coverage = { discovery: 'partial_conversation_list', discovery_evidence: evidence, requested_peer_ids: [peer, discovered],
    checked_peer_ids: [], failed_peer_ids: [discovered], checked_at: message.sent_at };
  const envelope = { version: 1, account_id: account, sender_user_id: sender, status: 'unavailable', reason: 'no complete history', coverage };
  const parse = (discovery_evidence: unknown) => parseReaderOutput(JSON.stringify({ ...envelope,
    coverage: { ...coverage, discovery_evidence } }), 0, account, sender);
  for (const state of ['partial', 'empty', 'unavailable']) {
    const valid = { ...evidence, stranger_folder: state };
    const parsed = parse(valid);
    assert.deepEqual(parsed.coverage?.discovery_evidence, valid, 'retained folder candidates survive temporary empty/missing views');
    assert.deepEqual(validateReaderScope(parsed, [peer], sender), parsed);
  }
  for (const invalid of [null, undefined, [peer], [sender], [discovered, discovered], [Array(24).fill('c')], ['d'.repeat(24)]]) {
    assert.equal(parse({ ...evidence, stranger_peer_ids: invalid }).coverage, undefined);
  }
  assert.equal(parse({ ...evidence, stranger_folder: 'unverified' }).coverage, undefined);

  const observedEmpty = parseReaderOutput(JSON.stringify({ ...envelope, coverage: {
    ...coverage, requested_peer_ids: [], failed_peer_ids: [], discovery_evidence: {
      ...evidence, peer_ids: [], stranger_peer_ids: [], stranger_folder: 'empty',
    },
  } }), 0, account, sender);
  assert.equal(observedEmpty.ok, false, 'an empty folder view cannot make an inbox read successful');
  assert.equal(observedEmpty.coverage?.discovery_evidence?.stranger_folder, 'empty');
  assert.deepEqual(validateReaderScope(observedEmpty, [], sender), observedEmpty);
});
