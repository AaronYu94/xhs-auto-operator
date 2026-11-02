import assert from 'node:assert/strict';
import { it } from 'node:test';
import { loadConfig } from '../../src/app/config.ts';
import { ValidationError } from '../../src/core/errors.ts';
import { confirmGoal, prepareGoal, goalScopeSummary } from '../../src/operator/goal-preparation.ts';
import { AutomotiveOperator } from '../../src/operator/operator.ts';
import { WorkflowEngine } from '../../src/operator/workflow-engine.ts';
import { GOAL_WORKFLOW, ensureQueriesStep, discoverStep } from '../../src/operator/workflows.ts';
import { SimulationXhsProvider } from '../../src/providers/xhs/simulation.ts';
import { createServer } from '../../src/server/app.ts';
import { signSession, SESSION_COOKIE } from '../../src/server/auth.ts';
import type { ServerRuntime } from '../../src/server/runtime.ts';
import { createTestContext } from '../helpers/context.ts';
import { dealerIdByKey, loadDealerFixture } from '../helpers/fixtures.ts';

function setup() {
  const ctx = createTestContext();
  const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
  const engine = new WorkflowEngine([{ name: GOAL_WORKFLOW, description: 'confirmed scope regression', steps: [ensureQueriesStep('goal'), discoverStep()] }]);
  return { ctx, dealerId, engine, operator: new AutomotiveOperator(engine) };
}
function snapshot(ctx: ReturnType<typeof createTestContext>) {
  const names = ctx.db.raw.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as { name: string }[];
  return names.map(({ name }) => ({ name, rows: ctx.db.raw.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '"').all() }));
}

it('HTTP preview is read-only, authenticated, CSRF-protected and returns correction warnings', async () => {
  const w = setup();
  let providerCalls = 0;
  w.ctx.xhs = new Proxy(w.ctx.xhs, { get(target, key) { const value = Reflect.get(target, key); return typeof value === 'function' ? () => { providerCalls++; throw new Error('preview touched provider'); } : value; } });
  const config = loadConfig({ APP_ENV: 'development', DATABASE_PATH: ':memory:', XHS_PROVIDER: 'none', LOG_LEVEL: 'silent', CONSOLE_PASSWORD: 'test-only-password', SESSION_SECRET: 'test-only-secret-01234567890123456789' });
  const server = createServer({ ...w, config } as unknown as ServerRuntime, { auth_enabled: true, cookie_secure: false });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as import('node:net').AddressInfo).port;
  const cookie = `${SESSION_COOKIE}=${signSession(server.consoleOptions.session_secret, { sub: 'tester', exp: Date.now() + 60000 })}`;
  const post = (body: unknown, headers: Record<string, string> = { cookie, 'x-console-request': '1' }) => fetch(`http://127.0.0.1:${port}/api/goals/preview`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  try {
    const before = snapshot(w.ctx);
    const input = { dealer_id: w.dealerId, text: '浙江宝马X3与问界M7比较的客户' };
    assert.equal((await post(input, { 'x-console-request': '1' })).status, 401);
    assert.equal((await post(input, { cookie })).status, 403);
    assert.equal((await post({ ...input, dealer_id: 'missing' })).status, 404);
    for (const text of ['浙江宝马X3与问界M7比较的客户', '浙江新能源客户', '广西鸿蒙智行客户', '全国新能源客户']) {
      const response = await post({ ...input, text });
      assert.equal(response.status, 200);
      const data = await response.json() as ReturnType<typeof prepareGoal>;
      assert.equal(data.can_confirm, true);
      assert.ok(data.queries.length);
      assert.ok(!data.queries.some(q => q.text.includes('杭州')));
      if (text.includes('比较')) { assert.match(data.summary, /X3/); assert.match(data.summary, /问界/); }
      if (text.includes('广西') || text.includes('全国')) assert.ok(data.warnings.some(w => w.code === 'out_of_area'));
    }
    for (const text of ['在火星找宝马客户', '火星市宝马客户', '找火星品牌客户', '在浙江找火星汽车客户', '火星地区客户', '浙江宝马X3纯电客户']) {
      const data = await (await post({ ...input, text })).json() as ReturnType<typeof prepareGoal>;
      assert.equal(data.can_confirm, false, text);
      assert.deepEqual(data.queries, []);
      assert.ok(data.warnings.some(w => w.blocking && /未识别|不符|能源|车型|范围/.test(w.message)));
    }
    assert.deepEqual(snapshot(w.ctx), before);
    assert.equal(providerCalls, 0);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); w.ctx.db.close(); }
});

it('confirmation rejects empty, forged, stale and invalid additions before any goal write', async () => {
  const { ctx, dealerId, operator } = setup();
  try {
    const text = '浙江岚图客户';
    const p = prepareGoal(ctx, dealerId, text);
    const valid = { fingerprint: p.fingerprint, selected_keys: [p.queries[0].key], additions: [] };
    const before = snapshot(ctx);
    for (const confirmation of [{ ...valid, selected_keys: [] }, { ...valid, selected_keys: ['foreign-key'] }, { ...valid, fingerprint: '0'.repeat(64) }, { ...valid, additions: [{ base_key: 'foreign', suffix: '价格' }] }, { ...valid, additions: [{ base_key: p.queries[0].key, suffix: '全国宝马' }] }, { ...valid, priority: 1 }]) {
      await assert.rejects(operator.submitGoal(ctx, { dealer_id: dealerId, text, actor: 'tester', confirmation }), ValidationError);
      assert.deepEqual(snapshot(ctx), before);
    }
    assert.throws(() => confirmGoal(ctx, dealerId, '在火星找宝马客户', valid), ValidationError);
    assert.throws(() => confirmGoal(ctx, dealerId, '找火星品牌客户', valid), ValidationError);
    const relative = '未来7天在浙江找岚图客户';
    const r = prepareGoal(ctx, dealerId, relative);
    ctx.clock.advance({ seconds: 20 });
    assert.doesNotThrow(() => confirmGoal(ctx, dealerId, relative, { fingerprint: r.fingerprint, selected_keys: [r.queries[0].key], additions: [] }));
    const old = prepareGoal(ctx, dealerId, '杭州宝马客户');
    ctx.db.table('dealers').update(dealerId, { city: '上海', province: '上海' });
    assert.throws(() => confirmGoal(ctx, dealerId, '杭州宝马客户', { fingerprint: old.fingerprint, selected_keys: [old.queries[0].key], additions: [] }), /范围已变化/);
  } finally { ctx.db.close(); }
});

it('confirmed removals and additions survive reload, retries, and drive actual search scope', async () => {
  const { ctx, dealerId, operator, engine } = setup();
  try {
    const provider = new SimulationXhsProvider(ctx.clock, { notes: [], profiles: [], inbox_scripts: [] });
    const calls: string[] = [];
    provider.searchNotes = async query => { calls.push(query); return { ok: true, data: [] }; };
    ctx.xhs = provider;
    const text = '浙江岚图客户';
    const p = prepareGoal(ctx, dealerId, text);
    const base = p.queries[0];
    const confirmation = { fingerprint: p.fingerprint, selected_keys: [base.key], additions: [{ base_key: base.key, suffix: '价格' }] };
    const { goal, run } = await operator.submitGoal(ctx, { dealer_id: dealerId, text, actor: 'tester', confirmation });
    assert.equal(run.status, 'SUCCEEDED', run.error ?? '');
    const stored = ctx.db.table('operator_goals').require(goal.id);
    const expected = [base.text, base.text + ' 价格'];
    assert.deepEqual(stored.spec.confirmed_search?.queries.map(q => q.text), expected);
    assert.deepEqual(new Set(calls), new Set(expected));
    assert.equal(ctx.db.table('search_queries').count({ dealer_id: dealerId }), 2);
    const output = engine.getRun(ctx, run.id).steps.find(s => s.step_key === 'ensure_queries')!.output;
    assert.deepEqual(output.search_area, { city: null, province: '浙江' });
    assert.deepEqual((output.query_ids as string[]).map(id => ctx.db.table('search_queries').require(id).text), expected);
    assert.deepEqual(output.goal_spec, stored.spec);
    const decision = ctx.db.table('agent_decisions').findOne({ decision_type: 'goal_planning', subject_id: goal.id })!;
    assert.deepEqual(decision.inputs.confirmation, confirmation);
    assert.ok((decision.output.preview as string[]).some(note => note.includes('将生成 2 个搜索词')));
    calls.length = 0;
    const again = await engine.start(ctx, GOAL_WORKFLOW, {}, { trigger: 'goal', dealer_id: dealerId, goal_id: goal.id });
    assert.equal(again.status, 'SUCCEEDED', again.error ?? '');
    assert.deepEqual(new Set(calls), new Set(expected));
    assert.match(goalScopeSummary(stored.spec, ctx.db.table('dealers').require(dealerId)), /岚图.*浙江/);
  } finally { ctx.db.close(); }
});

it('existing submitGoal callers without confirmation still create and run server-generated plans', async () => {
  const { ctx, dealerId, operator } = setup();
  try {
    const { goal, run } = await operator.submitGoal(ctx, { dealer_id: dealerId, text: '浙江新能源客户', actor: 'tester' });
    assert.equal(goal.spec.category, 'new_energy');
    assert.equal(goal.spec.confirmed_search, undefined);
    assert.ok(ctx.db.table('search_queries').count({ dealer_id: dealerId }) > 0);
    assert.ok(['SUCCEEDED', 'PARTIAL'].includes(run.status));
  } finally { ctx.db.close(); }
});

it('ordinary store-stock wording is not mistaken for geography', () => {
  const { ctx, dealerId } = setup();
  try {
    const plan = prepareGoal(ctx, dealerId, '找本店在售车型客户');
    assert.ok(plan.can_confirm);
    assert.ok(plan.queries.length);
    assert.throws(() => prepareGoal(ctx, dealerId, '在火星找宝马客户'), /地区未识别/);
  } finally { ctx.db.close(); }
});
