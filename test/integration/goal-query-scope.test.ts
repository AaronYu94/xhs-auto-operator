import assert from 'node:assert/strict';
import { it } from 'node:test';
import { newId } from '../../src/core/ids.ts';
import { parseGoal } from '../../src/operator/goal-parser.ts';
import { WorkflowEngine } from '../../src/operator/workflow-engine.ts';
import { ensureQueriesStep, discoverStep } from '../../src/operator/workflows.ts';
import { generateQueries } from '../../src/skills/acquisition/automotive-query-generation/index.ts';
import { runDiscovery } from '../../src/skills/acquisition/lead-discovery/index.ts';
import { ValidationError } from '../../src/core/errors.ts';
import { SimulationXhsProvider } from '../../src/providers/xhs/simulation.ts';
import { createTestContext } from '../helpers/context.ts';
import { loadDealerFixture, dealerIdByKey } from '../helpers/fixtures.ts';

for (const text of ['广西鸿蒙智行，问届、智届客户', '浙江岚图客户', '浙江新能源客户', '浙江宝马新能源客户', '浙江宝马i3新能源客户', '浙江宝马纯电客户', '浙江宝马X3与问界M7比较的客户']) {
  it(`workflow searches only its generated scope: ${text}`, async () => {
    const ctx = createTestContext();
    try {
      const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
      const dealer = ctx.db.table('dealers').require(dealerId);
      const at = ctx.clock.iso();
      const goal = ctx.db.table('operator_goals').insert({ id: newId('goal'), dealer_id: dealerId, text,
        spec: parseGoal(text, dealer, ctx.clock.now()), status: 'active', plan: [], created_at: at, updated_at: at });
      const old = ctx.db.table('search_queries').insert({ id: newId('q'), dealer_id: dealerId, goal_id: null,
        text: '惠州旧任务', query_class: 'location', brand: 'BMW', model: null, location: '惠州', priority: 1,
        status: 'active', parent_query_id: null, generation_reason: 'old', created_at: at, updated_at: at });
      // Shared texts retain their original goal_id; membership must use the current plan's IDs.
      const shared = generateQueries(ctx, { dealer_id: dealerId, goal: goal.spec, goal_id: 'previous_goal' });
      const provider = new SimulationXhsProvider(ctx.clock, { notes: [], profiles: [], inbox_scripts: [] });
      const calls: string[] = [];
      provider.searchNotes = async (query) => { calls.push(query); return { ok: true, data: [] }; };
      ctx.xhs = provider;
      const engine = new WorkflowEngine([{ name: 'scope', description: 'scope regression', steps: [ensureQueriesStep('goal'), discoverStep()] }]);
      const run = await engine.start(ctx, 'scope', { max_queries: 50 }, { trigger: 'goal', dealer_id: dealerId, goal_id: goal.id });
      assert.equal(run.status, 'SUCCEEDED', run.error ?? '');
      const steps = engine.getRun(ctx, run.id).steps;
      const planned = steps.find((s) => s.step_key === 'ensure_queries')!.output;
      const ids = planned.query_ids as string[];
      assert.ok(!ids.includes(old.id));
      assert.ok(ids.some((id) => shared.some((q) => q.id === id)));
      assert.ok(ids.every((id) => ctx.db.table('search_queries').require(id).goal_id !== goal.id));
      assert.ok(calls.length > 0);
      const allowed = ids.map((id) => ctx.db.table('search_queries').require(id).text);
      assert.ok(calls.every((query) => allowed.includes(query)));
      assert.ok(!calls.some((query) => /惠州|杭州/.test(query)));
      assert.deepEqual(planned.search_area, { city: null, province: goal.spec.province });
      if (/宝马(?:i3)?(?:新能源|纯电)/.test(text)) {
        assert.ok(calls.every((q) => q.includes(text.includes('纯电') ? '纯电车' : '新能源车')));
        assert.ok(calls.some((q) => q.includes('i3')));
        assert.ok(calls.every((q) => !/X3|3系|5系/.test(q)), calls.join('、'));
      }
      if (text.includes('新能源')) {
        assert.equal(goal.spec.category, 'new_energy');
        assert.ok(calls.every((q) => q.includes('新能源车')));
        assert.ok(calls.some((q) => q.startsWith('浙江')));
      }
      if (text.includes('岚图')) assert.ok(calls.every((q) => q.includes('岚图')));
      if (text.includes('鸿蒙')) assert.ok(calls.every((q) => /问界|智界|享界|尊界/.test(q)));
      const snapshot = ctx.db.table('audit_events').findMany({ action: 'discovery.scope_selected' }).at(-1)!;
      assert.deepEqual(snapshot.details.query_ids, (steps.find((s) => s.step_key === 'discover')!.output.runs as { query_id: string }[]).map((r) => r.query_id));
      ctx.db.table('operator_goals').update(goal.id, { spec: { type: 'lead_generation', models: [], location: '惠州' } });
      ctx.db.table('dealers').update(dealerId, { city: '惠州', province: '广东' });
      assert.deepEqual(ctx.db.table('audit_events').get(snapshot.id)!.details, snapshot.details);
      assert.deepEqual(engine.getRun(ctx, run.id).steps.find((s) => s.step_key === 'ensure_queries')!.output, planned);
    } finally { ctx.db.close(); }
  });
}

it('discovery rejects foreign goal/query IDs and an empty confirmed set never widens', async () => {
  const ctx = createTestContext();
  try {
    const summary = loadDealerFixture(ctx);
    const hz = dealerIdByKey(summary, 'hz-bmw');
    const sh = dealerIdByKey(summary, 'sh-bmw');
    const query = generateQueries(ctx, { dealer_id: sh, goal: { type: 'lead_generation', models: [] } })[0];
    await assert.rejects(runDiscovery(ctx, { dealer_id: hz, query_ids: [query.id] }), ValidationError);
    await assert.rejects(runDiscovery(ctx, { dealer_id: hz, goal_id: 'missing' }), ValidationError);
    generateQueries(ctx, { dealer_id: hz, goal: { type: 'lead_generation', models: [] } });
    const result = await runDiscovery(ctx, { dealer_id: hz, query_ids: [] });
    assert.equal(result.runs.length, 0);
    assert.ok(result.blocked);
  } finally { ctx.db.close(); }
});

it('a paused workflow keeps the confirmed area when goal/store data changes before discovery', async () => {
  const ctx = createTestContext();
  try {
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const dealer = ctx.db.table('dealers').require(dealerId);
    const at = ctx.clock.iso();
    const goal = ctx.db.table('operator_goals').insert({ id: newId('goal'), dealer_id: dealerId, text: '浙江岚图客户',
      spec: parseGoal('浙江岚图客户', dealer, ctx.clock.now()), status: 'active', plan: [], created_at: at, updated_at: at });
    const provider = new SimulationXhsProvider(ctx.clock, { notes: [], profiles: [], inbox_scripts: [] });
    const calls: string[] = [];
    provider.searchNotes = async (query) => { calls.push(query); return { ok: true, data: [] }; };
    ctx.xhs = provider;
    const engine = new WorkflowEngine([{ name: 'resume_scope', description: 'persisted scope', steps: [
      ensureQueriesStep('goal'),
      { key: 'edit_scope', agent: 'lead-hunting-agent', skill: 'automotive-query-generation', description: 'simulate edit while paused', run: () => {
        ctx.db.table('operator_goals').update(goal.id, { spec: { type: 'lead_generation', models: [], location: '惠州' } });
        ctx.db.table('dealers').update(dealerId, { city: '惠州', province: '广东' });
        return {};
      } },
      discoverStep(),
    ] }]);
    const run = await engine.start(ctx, 'resume_scope', {}, { trigger: 'goal', dealer_id: dealerId, goal_id: goal.id });
    assert.equal(run.status, 'SUCCEEDED', run.error ?? '');
    assert.ok(calls.some((q) => q.startsWith('浙江')));
    assert.ok(calls.every((q) => q.includes('岚图') && !q.includes('惠州')));
    const snapshot = ctx.db.table('audit_events').findMany({ action: 'discovery.scope_selected' }).at(-1)!;
    assert.deepEqual(snapshot.details.search_area, { city: null, province: '浙江' });
  } finally { ctx.db.close(); }
});

for (const text of ['浙江宝马X3新能源客户', '浙江宝马X3纯电客户']) {
  it(`incompatible model/category stops before any provider search: ${text}`, async () => {
    const ctx = createTestContext();
    try {
      const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
      const dealer = ctx.db.table('dealers').require(dealerId);
      const at = ctx.clock.iso();
      const goal = ctx.db.table('operator_goals').insert({ id: newId('goal'), dealer_id: dealerId, text,
        spec: parseGoal(text, dealer, ctx.clock.now()), status: 'active', plan: [], created_at: at, updated_at: at });
      const provider = new SimulationXhsProvider(ctx.clock, { notes: [], profiles: [], inbox_scripts: [] });
      const calls: string[] = [];
      provider.searchNotes = async (query) => { calls.push(query); return { ok: true, data: [] }; };
      ctx.xhs = provider;
      const engine = new WorkflowEngine([{ name: 'incompatible', description: '', steps: [ensureQueriesStep('goal'), discoverStep()] }]);
      const run = await engine.start(ctx, 'incompatible', {}, { trigger: 'goal', dealer_id: dealerId, goal_id: goal.id });
      assert.equal(run.status, 'FAILED');
      assert.match(run.error ?? '', /能源类型.*补充车型或调整搜索范围/);
      assert.deepEqual(calls, []);
      assert.equal(ctx.db.table('search_queries').count(), 0);
    } finally { ctx.db.close(); }
  });
}

it('natural unresolved brand requests require correction while plain geographic goals remain generic', () => {
  const ctx = createTestContext();
  try {
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const dealer = ctx.db.table('dealers').require(dealerId);
    assert.throws(() => parseGoal('浙江未收录品牌客户', dealer, ctx.clock.now()), /未识别品牌.*请补充/);
    assert.equal(ctx.db.table('search_queries').count(), 0);
    const goal = parseGoal('浙江客户', dealer, ctx.clock.now());
    assert.equal(goal.province, '浙江');
    assert.equal(goal.brand, undefined);
    assert.ok(generateQueries(ctx, { dealer_id: dealerId, goal }).length > 0);
  } finally { ctx.db.close(); }
});

for (const empty of [false, true]) it(`goal-only discovery honors confirmed membership including empty=${empty}`, async () => {
  const ctx = createTestContext();
  try {
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const dealer = ctx.db.table('dealers').require(dealerId);
    const spec = parseGoal('浙江岚图客户', dealer, ctx.clock.now());
    const defaults = generateQueries(ctx, { dealer_id: dealerId, goal: spec });
    const template = defaults[0]!;
    const selected = empty ? [] : [template.text, '岚图落地价 价格'];
    spec.confirmed_search = { fingerprint: 'a'.repeat(64), queries: selected.map(text => ({ text, query_class: 'transaction_intent' as const,
      brand: template.brand, model: template.model, location: template.location, priority: 1, generation_reason: 'confirmed' })) };
    const at = ctx.clock.iso();
    const goal = ctx.db.table('operator_goals').insert({ id: newId('goal'), dealer_id: dealerId, text: '浙江岚图客户', spec, status: 'active', plan: [], created_at: at, updated_at: at });
    if (!empty) generateQueries(ctx, { dealer_id: dealerId, goal: spec, goal_id: goal.id });
    const calls: string[] = [];
    const provider = new SimulationXhsProvider(ctx.clock, { notes: [], profiles: [], inbox_scripts: [] });
    provider.searchNotes = async query => { calls.push(query); return { ok: true, data: [] }; }; ctx.xhs = provider;
    const result = await runDiscovery(ctx, { dealer_id: dealerId, goal_id: goal.id, max_queries: 50 });
    assert.deepEqual([...calls].sort(), [...selected].sort());
    if (empty) assert.ok(result.blocked);
  } finally { ctx.db.close(); }
});
