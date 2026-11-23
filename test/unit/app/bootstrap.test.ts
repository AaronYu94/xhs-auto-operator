import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { createRuntime, resolveKnownInboxPeers } from '../../../src/app/bootstrap.ts';
import { loadConfig } from '../../../src/app/config.ts';
import { ManualClock } from '../../../src/core/clock.ts';
import { newId } from '../../../src/core/ids.ts';
import { silentLogger } from '../../../src/core/logger.ts';
import { DEFAULT_DAILY_SCHEDULE } from '../../../src/operator/scheduler.ts';
import { INTERRUPTED_ERROR } from '../../../src/operator/workflow-engine.ts';
import { startDmAgent } from '../../../src/providers/xhs/dm-agent.ts';
import type { DmReadRequest } from '../../../src/providers/xhs/dm-read.ts';
import { pollInbox, processInboundMessage } from '../../../src/skills/sales/conversation/index.ts';
import { TEST_NOW, createTestContext } from '../../helpers/context.ts';
import { accountIdByPlatformId, dealerIdByKey, loadDealerFixture, seedLead, seedAssignment, seedOutreach } from '../../helpers/fixtures.ts';

const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'xhs-runtime-'));
  dirs.push(dir);
  return join(dir, 'data', 'operator.db');
}

describe('createRuntime', () => {
  it('uses Gateway as the primary LLM, with a Studio model override and no adapter retries for Studio', async (t) => {
    const config = loadConfig({
      APP_ENV: 'test', DATABASE_PATH: ':memory:', AI_GATEWAY_API_KEY: 'gateway-test-key',
      LLM_MODEL: 'openai/primary', STUDIO_TEXT_MODEL: 'openai/studio',
    });
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 503 }));
    const runtime = await createRuntime(config, { logger: silentLogger });
    try {
      assert.equal(runtime.ctx.llm.status().provider, 'vercel');
      assert.equal(runtime.ctx.llm.status().model, 'openai/primary');
      assert.equal(runtime.ctx.creationLlm?.status().provider, 'vercel');
      assert.equal(runtime.ctx.creationLlm?.status().model, 'openai/studio');
      const failed = await runtime.ctx.creationLlm?.completeText({ purpose: 'test', system: '', prompt: '' });
      assert.ok(failed && !failed.ok);
      assert.match(failed.reason, /HTTP 503/);
      assert.equal(fetch.mock.callCount(), 1);
    } finally {
      await runtime.close();
    }
  });

  it('honors explicit provider choices for both general and Studio text', async () => {
    for (const provider of ['none', 'openrouter', 'anthropic']) {
      const config = loadConfig({
        APP_ENV: 'test', DATABASE_PATH: ':memory:', LLM_PROVIDER: provider,
        AI_GATEWAY_API_KEY: 'gateway-test-key', STUDIO_TEXT_MODEL: 'openai/studio',
        ...(provider === 'anthropic' ? { ANTHROPIC_API_KEY: 'anthropic-test-key' } : {}),
      });
      const runtime = await createRuntime(config, { logger: silentLogger });
      try {
        assert.equal(runtime.ctx.creationLlm, runtime.ctx.llm);
        assert.equal(runtime.ctx.llm.status().status, provider === 'anthropic' ? 'AVAILABLE' : 'UNAVAILABLE');
      } finally {
        await runtime.close();
      }
    }
  });

  it('persists across restart and recovers workflow runs interrupted by the restart', async () => {
    const dbPath = tempDbPath();
    const config = loadConfig({ APP_ENV: 'test', DATABASE_PATH: dbPath, XHS_PROVIDER: 'none' });
    const clock = new ManualClock(TEST_NOW);

    const first = await createRuntime(config, { clock, logger: silentLogger });
    const dealerId = dealerIdByKey(loadDealerFixture(first.ctx), 'hz-bmw');
    assert.equal(first.ensureSchedules(), 2);
    assert.equal(first.ctx.db.table('schedules').count({ dealer_id: dealerId }), DEFAULT_DAILY_SCHEDULE.length);
    assert.ok(first.ctx.skills.list().length >= 20);
    assert.equal(first.ctx.xhs.mode, 'none');
    // a run left RUNNING by a crashed process
    const stuck = first.ctx.db.table('workflow_runs').insert({
      id: newId('wf'),
      workflow: 'lead_discovery',
      dealer_id: dealerId,
      goal_id: null,
      trigger: 'schedule',
      status: 'RUNNING',
      input: { dealer_id: dealerId },
      output: {},
      error: null,
      resumed_from_run_id: null,
      started_at: clock.iso(),
      finished_at: null,
    });
    const stop = first.startScheduler();
    assert.equal(typeof stop, 'function');
    stop();
    await first.close();
    await first.close(); // idempotent

    const second = await createRuntime(config, { clock, logger: silentLogger });
    try {
      assert.equal(second.ctx.db.table('dealers').count(), 2, 'dealer data survived the restart');
      assert.equal(second.ctx.db.table('xhs_accounts').count({ dealer_id: dealerId }), 6);
      assert.deepEqual(
        second.recovered.map((r) => r.id),
        [stuck.id],
      );
      const recovered = second.ctx.db.table('workflow_runs').require(stuck.id);
      assert.equal(recovered.status, 'FAILED');
      assert.equal(recovered.error, INTERRUPTED_ERROR);
      const migrations = second.ctx.db.all<{ version: number }>('SELECT version FROM schema_migrations ORDER BY version');
      assert.ok(migrations.map((m) => m.version).includes(3));
      // the resumed run executes with the real workflows (no provider → honest skip, not a crash)
      const resumed = await second.engine.resume(second.ctx, stuck.id);
      assert.notEqual(resumed.status, 'RUNNING');
    } finally {
      await second.close();
    }
  });

  it('simulation provider in development gets the internal → platform account mapping', async () => {
    const config = loadConfig({ APP_ENV: 'development', DATABASE_PATH: tempDbPath(), XHS_PROVIDER: 'simulation' });
    const runtime = await createRuntime(config, { clock: new ManualClock(TEST_NOW), logger: silentLogger });
    try {
      assert.equal(runtime.ctx.xhs.mode, 'simulation');
      const report = await runtime.ctx.xhs.capabilities(null);
      assert.equal(report.mode, 'simulation');
    } finally {
      await runtime.close();
    }
  });

  it('refuses to start without a valid configuration (no silent defaults in production)', () => {
    assert.throws(() => loadConfig({ APP_ENV: 'production', XHS_PROVIDER: 'simulation' }), /模拟数据不允许用于生产环境/);
  });
});

it('known inbox peers include contacted customers and assigned pending first touches only in their account and dealer', () => {
  const ctx = createTestContext();
  try {
    const fixture = loadDealerFixture(ctx);
    const accountId = accountIdByPlatformId(fixture, 'xhs-hz-sales-wang');
    const otherAccount = accountIdByPlatformId(fixture, 'xhs-hz-sales-li');
    const account = ctx.db.table('xhs_accounts').require(accountId);
    const otherDealer = ctx.db.table('dealers').findMany({}).find((row) => row.id !== account.dealer_id)!;
    const sent = seedLead(ctx, { dealer_id: account.dealer_id, platform_user_id: '111111111111111111111111' });
    const manual = seedLead(ctx, { dealer_id: account.dealer_id, platform_user_id: '222222222222222222222222' });
    const pending = seedLead(ctx, { dealer_id: account.dealer_id, platform_user_id: '333333333333333333333333' });
    const other = seedLead(ctx, { dealer_id: account.dealer_id, platform_user_id: '444444444444444444444444' });
    const crossDealer = seedLead(ctx, { dealer_id: otherDealer.id, platform_user_id: '555555555555555555555555' });
    const conversation = seedLead(ctx, { dealer_id: account.dealer_id, platform_user_id: '666666666666666666666666' });
    for (const [lead, owner, status] of [
      [sent, accountId, 'SENT'], [manual, accountId, 'SENT_MANUALLY'], [pending, accountId, 'APPROVED'],
      [other, otherAccount, 'SENT'], [crossDealer, accountId, 'SENT'],
    ] as const) {
      const assignment = seedAssignment(ctx, { lead_id: lead.id, account_id: owner });
      seedOutreach(ctx, { lead_id: lead.id, account_id: owner, assignment_id: assignment.id, status });
    }
    for (const lead of [sent, conversation, crossDealer]) {
      ctx.db.table('conversations').insert({
        id: newId('conv'), lead_id: lead.id, account_id: accountId, status: 'open', slots: {},
        ai_turns: 0, needs_human: false, handoff_reason: null, last_message_at: ctx.clock.iso(),
        created_at: ctx.clock.iso(), updated_at: ctx.clock.iso(),
      });
    }
    assert.deepEqual(resolveKnownInboxPeers(ctx.db, accountId), [sent.platform_user_id, manual.platform_user_id, pending.platform_user_id, conversation.platform_user_id]);
    const assignment = ctx.db.table('lead_assignments').findOne({ lead_id: pending.id, active: true })!;
    ctx.db.table('lead_assignments').update(assignment.id, { active: false });
    assert.deepEqual(resolveKnownInboxPeers(ctx.db, accountId), [sent.platform_user_id, manual.platform_user_id, conversation.platform_user_id]);
    assert.deepEqual(resolveKnownInboxPeers(ctx.db, otherAccount), [other.platform_user_id]);
    assert.deepEqual(resolveKnownInboxPeers(ctx.db, account.platform_account_id!), [], 'configured label is not an internal account id');
    assert.deepEqual(resolveKnownInboxPeers(ctx.db, 'unknown'), []);
  } finally { ctx.db.close(); }
});

it('runtime discovers without known leads and wires later DB peer seeds using the internal account id', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xhs-inbox-scope-')); dirs.push(dir);
  const helper = join(dir, 'reader');
  const argsPath = join(dir, 'args.json');
  const sender = '687f3220000000001d00a4e4';
  const discoveredPeer = 'c'.repeat(24);
  writeFileSync(helper, `#!${process.execPath}
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(argsPath)}, JSON.stringify(process.argv.slice(2)));
const value = flag => process.argv[process.argv.indexOf(flag) + 1];
const known = process.argv.flatMap((arg, index) => arg === '-peer-uid' ? [process.argv[index + 1]] : []);
const discovered = ${JSON.stringify(discoveredPeer)};
const at = '2026-09-12T02:00:00.000Z';
console.log(JSON.stringify({version:1,account_id:value('-account-id'),sender_user_id:value('-sender-uid'),status:'ok',messages:[{
  account_id:value('-account-id'),provider_message_id:'discovered-inbound',from_user_id:discovered,from_nickname:null,content:'fixture inquiry',
  sent_at:at,observed_at:at,timestamp_source:'platform',provider_sequence:'1',history_baseline:false
}],coverage:{discovery:'partial_conversation_list',requested_peer_ids:[...new Set([...known,discovered])],checked_peer_ids:known.length?known:[discovered],failed_peer_ids:[],checked_at:at,
  discovery_evidence:{sender_user_id:value('-sender-uid'),peer_ids:[discovered],source:'browser_conversation_list',checked_at:at,stranger_folder:'unverified'}
}}));
`);
  chmodSync(helper, 0o700);
  mkdirSync(join(dir, 'slot1'));
  writeFileSync(join(dir, 'slot1', 'cookies.json'), '[]');
  const config = loadConfig({ APP_ENV: 'test', DATABASE_PATH: ':memory:', XHS_PROVIDER: 'none' });
  const endpoint = 'http://127.0.0.1:18061/mcp';
  config.xhs = {
    kind: 'mcp', mcp: { account_endpoints: {}, instance_pool: { slot1: { url: endpoint } }, dm_reader: { helper_path: helper, data_dir: dir } },
    fetchImpl: (async (_input, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.id === undefined) return new Response(null, { status: 202 });
      const result = body.method === 'initialize' ? { protocolVersion: '2025-06-18', serverInfo: { name: 'test' }, capabilities: {} }
        : body.method === 'tools/list' ? { tools: [{ name: 'check_login_status' }, { name: 'get_my_identity' }] }
        : { content: [{ type: 'text', text: body.params.name === 'check_login_status' ? '✅ 已登录' : JSON.stringify({ userId: sender, userBasicInfo: { nickname: 'own' } }) }] };
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }), { headers: { 'content-type': 'application/json' } });
    }) as typeof fetch,
  };
  const runtime = await createRuntime(config, { clock: new ManualClock(TEST_NOW), logger: silentLogger });
  try {
    const fixture = loadDealerFixture(runtime.ctx);
    const accountId = accountIdByPlatformId(fixture, 'xhs-hz-sales-wang');
    runtime.ctx.db.table('xhs_accounts').update(accountId, { mcp_endpoint_url: endpoint });
    assert.deepEqual(resolveKnownInboxPeers(runtime.ctx.db, accountId), []);
    const firstRead = await runtime.ctx.xhs.listInboundMessages(accountId, null);
    assert.ok(firstRead.ok);
    assert.equal(firstRead.coverage?.discovery, 'partial_conversation_list');
    assert.deepEqual(firstRead.coverage?.checked_peer_ids, [discoveredPeer]);
    assert.equal(firstRead.data[0].from_user_id, discoveredPeer);
    assert.equal(firstRead.data[0].account_id, accountId, 'discovered inbound maps to internal receiving account');
    const firstArgs = JSON.parse(readFileSync(argsPath, 'utf8')) as string[];
    assert.equal(firstArgs.includes('-peer-uid'), false, 'helper must execute even without a known lead');
    const account = runtime.ctx.db.table('xhs_accounts').require(accountId);
    const lead = seedLead(runtime.ctx, { dealer_id: account.dealer_id, platform_user_id: '5a5ad21f4eacab4fe4b19852' });
    const assignment = seedAssignment(runtime.ctx, { lead_id: lead.id, account_id: accountId });
    seedOutreach(runtime.ctx, { lead_id: lead.id, account_id: accountId, assignment_id: assignment.id });
    const read = await runtime.ctx.xhs.listInboundMessages(accountId, null);
    assert.ok(read.ok);
    assert.deepEqual(read.coverage?.checked_peer_ids, [lead.platform_user_id]);
    const args = JSON.parse(readFileSync(argsPath, 'utf8')) as string[];
    assert.equal(args[args.indexOf('-account-id') + 1], account.platform_account_id);
    assert.equal(args[args.indexOf('-sender-uid') + 1], sender);
    assert.equal(args[args.indexOf('-peer-uid') + 1], lead.platform_user_id);
  } finally { await runtime.close(); }
});

it('privileged inbox keeps active and newly discovered reads with >5000 known peers and resumes attempted history after restart', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'xhs-inbox-window-'))); dirs.push(dir);
  const slot = join(dir, 'slot1'); mkdirSync(slot);
  writeFileSync(join(slot, 'cookies.json'), '[]');
  const helper = join(dir, 'reader'); writeFileSync(helper, '', { mode: 0o700 });
  const socketPath = join(dir, 'dm.sock');
  const sender = '687f3220000000001d00a4e4';
  const active = 'e'.repeat(24);
  const discovered = 'f'.repeat(24);
  const uid = (n: number) => n.toString(16).padStart(24, '0');
  const clock = new ManualClock(TEST_NOW);
  const requests: DmReadRequest[] = [];
  const attemptedHistory: string[] = [];
  let mode: 'ok' | 'peer-failure' | 'forged' = 'ok';
  const server = await startDmAgent({
    socketPath, dataDir: dir, allowedInstances: ['slot1'], sendHelperPath: helper, readHelperPath: helper,
    readRunner: async r => {
      requests.push(r);
      assert.equal(r.helperPath, helper);
      assert.deepEqual(r.priorityPeerPlatformUserIds, [active]);
      assert.ok(r.peerPlatformUserIds.length <= 4);
      assert.deepEqual(Object.keys(r.seedReplaySince ?? {}), r.peerPlatformUserIds);
      const history = r.peerPlatformUserIds.find(peer => peer !== active)!;
      attemptedHistory.push(history);
      const at = clock.iso();
      const coverage = {
        discovery: 'partial_conversation_list' as const, requested_peer_ids: [...new Set([...r.peerPlatformUserIds, discovered])],
        checked_peer_ids: mode === 'peer-failure' ? [] : [active, discovered, history],
        failed_peer_ids: mode === 'peer-failure' ? [history] : [], checked_at: at,
        discovery_evidence: { sender_user_id: sender, peer_ids: [discovered], source: 'browser_conversation_list' as const,
          checked_at: at, stranger_folder: 'unverified' as const },
      };
      if (mode === 'peer-failure') return { ok: false, status: 'UNAVAILABLE', reason: 'incomplete peer history', coverage };
      return { ok: true, senderPlatformUserId: sender, coverage, messages: requests.length === 1 || mode === 'forged' ? [{
        account_id: r.accountId, provider_message_id: 'window-fixture-message', from_user_id: mode === 'forged' ? uid(5001) : discovered,
        from_nickname: null, content: 'fixture inquiry', sent_at: at, observed_at: at, timestamp_source: 'observed',
        provider_sequence: '1', history_baseline: true,
      }] : [] };
    },
  });
  const config = loadConfig({ APP_ENV: 'test', DATABASE_PATH: join(dir, 'operator.db'), XHS_PROVIDER: 'none' });
  const endpoint = 'http://127.0.0.1:18061/mcp';
  config.xhs = {
    kind: 'mcp', mcp: { account_endpoints: {}, instance_pool: { slot1: { url: endpoint } },
      dm_reader: { helper_path: helper, data_dir: dir }, dm_agent_socket: socketPath, dm_agent_instances: ['slot1'] },
    fetchImpl: (async (_input, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.id === undefined) return new Response(null, { status: 202 });
      const result = body.method === 'initialize' ? { protocolVersion: '2025-06-18', serverInfo: { name: 'test' }, capabilities: {} }
        : body.method === 'tools/list' ? { tools: [{ name: 'get_my_identity' }] }
        : { content: [{ type: 'text', text: JSON.stringify({ userId: sender, userBasicInfo: { nickname: 'own' } }) }] };
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }), { headers: { 'content-type': 'application/json' } });
    }) as typeof fetch,
  };
  let runtime: Awaited<ReturnType<typeof createRuntime>> | undefined;
  try {
    runtime = await createRuntime(config, { clock, logger: silentLogger });
    const ctx = runtime.ctx;
    const fixture = loadDealerFixture(ctx);
    const accountId = accountIdByPlatformId(fixture, 'xhs-hz-sales-wang');
    const account = ctx.db.table('xhs_accounts').update(accountId, { mcp_endpoint_url: endpoint, duties: ['sales'] });
    await processInboundMessage(ctx, { account_id: accountId, platform_user_id: active, content: 'fixture inquiry',
      provider_message_id: 'active-fixture', received_at: clock.iso(), source: 'provider' }, { deferAutomaticDispatch: true });
    ctx.db.tx(() => {
      for (let i = 1; i <= 5001; i++) {
        const lead = seedLead(ctx, { dealer_id: account.dealer_id, platform_user_id: uid(i) });
        ctx.db.table('conversations').insert({
          id: newId('conv'), lead_id: lead.id, account_id: accountId, status: 'open', slots: {}, ai_turns: 0,
          needs_human: false, handoff_reason: null, last_message_at: clock.iso(), created_at: clock.iso(), updated_at: clock.iso(),
        });
      }
    });
    assert.equal(resolveKnownInboxPeers(ctx.db, accountId).length, 5002);
    const first = await pollInbox(ctx, accountId);
    assert.equal(first.status, 'AVAILABLE');
    assert.equal(first.processed, 1);
    assert.deepEqual(first.coverage?.checked_peer_ids, [active, discovered, uid(1)]);
    const checkpoint = ctx.db.get('SELECT last_message_at FROM inbox_poll_checkpoints WHERE account_id=?', accountId);
    assert.ok(checkpoint);
    assert.equal(ctx.db.get<{ replayed_at: string }>('SELECT replayed_at FROM inbox_seed_replay WHERE account_id=? AND sender_uid=? AND peer_id=?',
      accountId, sender, uid(1))?.replayed_at, clock.iso());

    mode = 'forged';
    assert.equal((await ctx.xhs.listInboundMessages(accountId, null)).ok, false, 'a known DB peer outside this seed batch is not in scope');
    mode = 'peer-failure';
    const failed = await pollInbox(ctx, accountId);
    assert.equal(failed.status, 'UNAVAILABLE');
    assert.deepEqual(failed.coverage?.failed_peer_ids, [uid(2)]);
    assert.deepEqual(ctx.db.get('SELECT last_message_at FROM inbox_poll_checkpoints WHERE account_id=?', accountId), checkpoint);
    assert.deepEqual({ ...ctx.db.get<{ needs_complete_read: number; last_success_at: string | null }>('SELECT needs_complete_read,last_success_at FROM inbox_peer_health WHERE account_id=? AND peer_id=?',
      accountId, uid(2)) }, { needs_complete_read: 1, last_success_at: null });
    await runtime.close();
    runtime = await createRuntime(config, { clock, logger: silentLogger });
    mode = 'ok';
    const recovered = await runtime.ctx.xhs.listInboundMessages(accountId, clock.iso());
    assert.ok(recovered.ok);
    assert.deepEqual(recovered.coverage?.checked_peer_ids, [active, discovered, uid(3)]);
    assert.deepEqual(attemptedHistory, [uid(1), uid(2), uid(2), uid(3)]);
    assert.equal(requests[3].seedReplaySince?.[uid(4)], null, 'the advancing account watermark does not erase the original floor for previously omitted seeds');
  } finally {
    await runtime?.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

it('isolated inbox polling is sequential, sales-only, never sends, and stops on close', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const ctx = createTestContext();
  const fixture = loadDealerFixture(ctx);
  const accounts = ctx.db.table('xhs_accounts').findMany({});
  for (const account of accounts) ctx.db.table('xhs_accounts').update(account.id, { duties: [] });
  const [sales, paused, removed, legacy] = accounts;
  ctx.db.table('xhs_accounts').update(sales.id, { duties: ['sales'], status: 'active' });
  ctx.db.table('xhs_accounts').update(paused.id, { duties: ['sales'], status: 'paused' });
  ctx.db.table('xhs_accounts').update(removed.id, { duties: ['sales'], status: 'active', removed_at: ctx.clock.iso() });
  ctx.db.table('xhs_accounts').update(legacy.id, { duties: null, status: 'active' });
  const { buildReport } = await import('../../../src/providers/xhs/unavailable.ts');
  ctx.xhs.capabilities = async (id) => buildReport('test', 'live', id ?? null, ctx.clock, { receive_messages: { status: 'AVAILABLE', reason: 'test' } });
  const reads: string[] = [];
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  ctx.xhs.listInboundMessages = async (id) => { reads.push(id); await pending; return { ok: true, data: [] }; };
  let sends = 0;
  ctx.xhs.sendMessage = async () => { sends++; throw new Error('must never send'); };
  const config = loadConfig({ APP_ENV: 'test', DATABASE_PATH: ':memory:', XHS_PROVIDER: 'none', XHS_DM_POLL_INTERVAL_MS: '1000', SCHEDULER_ENABLED: 'false' });
  config.xhs = { kind: 'mcp', mcp: { account_endpoints: {}, dm_reader: { helper_path: '/unused', data_dir: '/unused' } } };
  const runtime = await createRuntime(config, { db: ctx.db, clock: ctx.clock, xhs: ctx.xhs, logger: silentLogger });
  assert.equal(reads.length, 0, 'no startup poll');
  t.mock.timers.tick(1000);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(reads, [sales.id]);
  t.mock.timers.tick(5000);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(reads, [sales.id], 'blocked read prevents overlapping ticks');
  let closed = false;
  const closing = runtime.close().then(() => { closed = true; });
  await Promise.resolve();
  assert.equal(closed, false, 'database stays open until the active read completes');
  release();
  await closing;
  t.mock.timers.tick(5000);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(reads, [sales.id]);
  assert.equal(sends, 0);
  assert.equal(config.scheduler.enabled, false);
  assert.ok(fixture);
});

it('isolated polling stays off without both interval and reader configuration', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  for (const withReader of [true, false]) {
    const ctx = createTestContext();
    loadDealerFixture(ctx);
    let probes = 0;
    ctx.xhs.listInboundMessages = async () => { probes++; throw new Error('disabled'); };
    const config = loadConfig({ APP_ENV: 'test', DATABASE_PATH: ':memory:', XHS_PROVIDER: 'none', ...(withReader ? {} : { XHS_DM_POLL_INTERVAL_MS: '1000' }) });
    config.xhs = { kind: 'mcp', mcp: { account_endpoints: {}, ...(withReader ? { dm_reader: { helper_path: '/unused', data_dir: '/unused' } } : {}) } };
    const runtime = await createRuntime(config, { db: ctx.db, clock: ctx.clock, xhs: ctx.xhs, logger: silentLogger });
    try {
      t.mock.timers.tick(5000);
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(probes, 0);
    } finally { await runtime.close(); }
  }
});

it('isolated polling backs off one account, redacts diagnostics, and continues reading other accounts', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const ctx = createTestContext();
  loadDealerFixture(ctx);
  const accounts = ctx.db.table('xhs_accounts').findMany({});
  for (const account of accounts) ctx.db.table('xhs_accounts').update(account.id, { duties: [] });
  ctx.db.table('xhs_accounts').update(accounts[0].id, { duties: ['sales'], status: 'active' });
  const [failing, working] = accounts;
  ctx.db.table('xhs_accounts').update(working.id, { duties: ['sales'], status: 'active' });
  const reads: string[] = [];
  ctx.xhs.capabilities = async () => assert.fail('the read is the authoritative provider check');
  ctx.xhs.listInboundMessages = async id => {
    reads.push(id);
    if (id === failing.id) throw new Error('cookie=SECRET customer private message');
    return { ok: true, data: [] };
  };
  const warnings: unknown[] = [];
  const logger = { ...silentLogger, warn: (event: string, fields?: unknown) => { warnings.push({ event, fields }); } };
  const config = loadConfig({ APP_ENV: 'test', DATABASE_PATH: ':memory:', XHS_PROVIDER: 'none', XHS_DM_POLL_INTERVAL_MS: '1000' });
  config.xhs = { kind: 'mcp', mcp: { account_endpoints: {}, dm_reader: { helper_path: '/unused', data_dir: '/unused' } } };
  const runtime = await createRuntime(config, { db: ctx.db, clock: ctx.clock, xhs: ctx.xhs, logger });
  try {
    const tick = async (seconds: number) => {
      ctx.clock.advance({ seconds });
      t.mock.timers.tick(1000);
      await new Promise<void>((resolve) => setImmediate(resolve));
    };
    await tick(1);
    await tick(59);
    await tick(1);
    assert.equal(reads.filter(id => id === failing.id).length, 2);
    assert.equal(reads.filter(id => id === working.id).length, 3);
    assert.equal(warnings.length, 2);
    assert.ok(!JSON.stringify(warnings).includes('SECRET'));
    assert.ok(!JSON.stringify(warnings).includes(accounts[0].id));
    assert.deepEqual(warnings[0], { event: 'inbox.poll_status', fields: { account_id: '…' + failing.id.slice(-8), status: 'UNAVAILABLE' } });
  } finally { await runtime.close(); }
});
