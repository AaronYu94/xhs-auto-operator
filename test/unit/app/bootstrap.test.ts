import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

it('known inbox peers include only sent outreach or conversations for the internal account and its dealer', () => {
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
    assert.deepEqual(resolveKnownInboxPeers(ctx.db, accountId), [sent.platform_user_id, manual.platform_user_id, conversation.platform_user_id]);
    assert.deepEqual(resolveKnownInboxPeers(ctx.db, otherAccount), [other.platform_user_id]);
    assert.deepEqual(resolveKnownInboxPeers(ctx.db, account.platform_account_id!), [], 'configured label is not an internal account id');
    assert.deepEqual(resolveKnownInboxPeers(ctx.db, 'unknown'), []);
  } finally { ctx.db.close(); }
});

it('runtime wires DB known-customer scope into reader arguments using the internal account id', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xhs-inbox-scope-')); dirs.push(dir);
  const helper = join(dir, 'reader');
  const argsPath = join(dir, 'args.json');
  const sender = '687f3220000000001d00a4e4';
  writeFileSync(helper, `#!${process.execPath}
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(argsPath)}, JSON.stringify(process.argv.slice(2)));
const value = flag => process.argv[process.argv.indexOf(flag) + 1];
console.log(JSON.stringify({version:1,account_id:value('-account-id'),sender_user_id:value('-sender-uid'),status:'ok',messages:[]}));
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
    assert.deepEqual(await runtime.ctx.xhs.listInboundMessages(accountId, null), { ok: true, data: [] });
    const account = runtime.ctx.db.table('xhs_accounts').require(accountId);
    const lead = seedLead(runtime.ctx, { dealer_id: account.dealer_id, platform_user_id: '5a5ad21f4eacab4fe4b19852' });
    const assignment = seedAssignment(runtime.ctx, { lead_id: lead.id, account_id: accountId });
    seedOutreach(runtime.ctx, { lead_id: lead.id, account_id: accountId, assignment_id: assignment.id });
    assert.deepEqual(await runtime.ctx.xhs.listInboundMessages(accountId, null), { ok: true, data: [] });
    const args = JSON.parse(readFileSync(argsPath, 'utf8')) as string[];
    assert.equal(args[args.indexOf('-account-id') + 1], account.platform_account_id);
    assert.equal(args[args.indexOf('-sender-uid') + 1], sender);
    assert.equal(args[args.indexOf('-peer-uid') + 1], lead.platform_user_id);
  } finally { await runtime.close(); }
});
