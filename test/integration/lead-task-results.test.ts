import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTestContext } from '../helpers/context.ts';
import { dealerIdByKey, loadDealerFixture, seedLead } from '../helpers/fixtures.ts';
import { upsertLeadFromSignal } from '../../src/skills/acquisition/lead-deduplication/index.ts';
import { getTaskLeadResults } from '../../src/server/lead-task-results.ts';
import { leadInbox } from '../../src/server/api/leads.ts';
import type { IntentDetection } from '../../src/core/types.ts';

function setup() {
  const ctx = createTestContext();
  const fixture = loadDealerFixture(ctx);
  const dealer = dealerIdByKey(fixture, 'hz-bmw');
  const run = (id: string) => ctx.db.table('workflow_runs').insert({ id, dealer_id: dealer, goal_id: null, workflow: 'lead_discovery', trigger: 'manual', status: 'SUCCEEDED', input: {}, output: {}, error: null, resumed_from_run_id: null, started_at: ctx.clock.iso(), finished_at: ctx.clock.iso() });
  return { ctx, dealer, run };
}
const detection: IntentDetection = { is_purchase_signal: true, intent: { brand: 'BMW', model: 'i3', purchase_stage: 'active_shopping' }, evidence: [], transaction_questions: [], strength: 1, negative: false, engine: 'rules' };

test('two tasks share one customer and signal; extra signals and retries preserve creation attribution', () => {
  const { ctx, dealer, run } = setup();
  run('run_first'); run('run_second');
  const input = { dealer_id: dealer, identity: { platform_user_id: 'repeat-buyer', username: '买车客户' }, signal: { source_type: 'import' as const, content: '想买i3', signal_at: ctx.clock.iso(), detection } };
  ctx.runId = 'run_first';
  const first = upsertLeadFromSignal(ctx, input);
  upsertLeadFromSignal(ctx, input);
  upsertLeadFromSignal(ctx, { ...input, signal: { ...input.signal, content: 'i3有现车吗' } });
  ctx.runId = 'run_second';
  const duplicate = upsertLeadFromSignal(ctx, input);
  assert.equal(duplicate.signal, null);
  assert.equal(ctx.db.table('leads').count(), 1);
  assert.equal(ctx.db.table('lead_signals').count(), 2);
  assert.deepEqual(getTaskLeadResults(ctx, dealer, 'run_first').new_lead_ids, [first.lead.id]);
  assert.deepEqual(getTaskLeadResults(ctx, dealer, 'run_first').repeated_lead_ids, []);
  assert.deepEqual(getTaskLeadResults(ctx, dealer, 'run_second').repeated_lead_ids, [first.lead.id]);
  assert.equal(ctx.db.table('lead_signals').get(first.signal!.id)!.search_run_id, null);
  const counts = { total: 0 };
  assert.equal(leadInbox(ctx, { dealer_id: dealer, filters: {}, workflow_run_id: 'run_second', limit: 50, offset: 0 }, counts).length, 1);
  assert.equal(counts.total, 1);
  assert.throws(() => getTaskLeadResults(ctx, 'other-dealer', 'run_first'));
  assert.throws(() => leadInbox(ctx, { dealer_id: dealer, filters: {}, workflow_run_id: 'unknown', limit: 50, offset: 0 }));
  ctx.db.migrate(); ctx.db.migrate();
  assert.equal(ctx.db.table('workflow_signal_hits').count(), 3);
});

test('entry date uses store midnight and filters before pagination beyond 500 rows', () => {
  const { ctx, dealer } = setup();
  for (let i = 0; i < 505; i++) seedLead(ctx, { dealer_id: dealer, platform_user_id: `old-${i}` });
  const target = seedLead(ctx, { dealer_id: dealer, platform_user_id: 'late-low-score' });
  ctx.db.table('leads').update(target.id, { username: '唯一客户', intent: { brand: 'BMW' }, score: 0, created_at: '2026-09-11T16:00:00.000Z', last_signal_at: '2026-08-01T00:00:00.000Z' });
  const counts = { total: 0 };
  const result = leadInbox(ctx, { dealer_id: dealer, filters: { brand: 'BMW' }, q: '唯一客户', discovered_from: '2026-09-12', discovered_to: '2026-09-12', limit: 1, offset: 0 }, counts);
  assert.deepEqual(result.map(r => r.lead_id), [target.id]);
  assert.equal(counts.total, 1);
  assert.equal(leadInbox(ctx, { dealer_id: dealer, filters: {}, q: '唯一客户', discovered_to: '2026-09-11', limit: 50, offset: 0 }).length, 0);
});

test('legacy touched IDs stay task-scoped with unknown creation attribution; foreign IDs are excluded', () => {
  const { ctx, dealer, run } = setup();
  run('run_legacy');
  const lead = seedLead(ctx, { dealer_id: dealer, platform_user_id: 'legacy' });
  ctx.db.table('workflow_steps').insert({ id: 'step_legacy', run_id: 'run_legacy', step_key: 'discover', skill: 'lead-discovery', agent: 'lead-hunting-agent', seq: 0, status: 'SUCCEEDED', output: { leads_touched: [lead.id, 'unknown'] }, error: null, started_at: ctx.clock.iso(), finished_at: ctx.clock.iso(), attempts: 1 });
  const result = getTaskLeadResults(ctx, dealer, 'run_legacy');
  assert.deepEqual(result.lead_ids, [lead.id]);
  assert.deepEqual(result.new_lead_ids, []);
  assert.deepEqual(result.repeated_lead_ids, []);
  assert.equal(result.unattributed_count, 1);
  assert.equal(leadInbox(ctx, { dealer_id: dealer, filters: {}, workflow_run_id: 'run_legacy', limit: 50, offset: 0 }).length, 1);
  assert.throws(() => leadInbox(ctx, { dealer_id: dealer, filters: {}, goal_id: 'unknown', limit: 50, offset: 0 }));
});

test('entry dates honor Tokyo midnight and the New York DST day', () => {
  const { ctx, dealer } = setup();
  const store = ctx.db.table('dealers').require(dealer);
  const lead = seedLead(ctx, { dealer_id: dealer, platform_user_id: 'timezone-buyer' });
  for (const [timezone, day, start, end] of [
    ['Asia/Tokyo', '2026-09-12', '2026-09-11T15:00:00.000Z', '2026-09-12T15:00:00.000Z'],
    ['America/New_York', '2026-11-01', '2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z'],
  ]) {
    ctx.db.table('dealers').update(dealer, { settings: { ...store.settings, timezone } });
    const q = { dealer_id: dealer, filters: {}, discovered_from: day, discovered_to: day, limit: 50, offset: 0 };
    ctx.db.table('leads').update(lead.id, { created_at: start });
    assert.equal(leadInbox(ctx, q).length, 1, `${timezone} includes local midnight`);
    ctx.db.table('leads').update(lead.id, { created_at: end });
    assert.equal(leadInbox(ctx, q).length, 0, `${timezone} excludes next local midnight`);
  }
});

test('creation aggregation preserves uncertainty: 1 wins, then NULL, then 0', () => {
  for (const flags of [[null, 0], [null, 1], [1, 0], [0, 0]]) {
    const { ctx, dealer, run } = setup();
    run('run_precedence'); ctx.runId = 'run_precedence';
    let leadId = '';
    for (const [index, flag] of flags.entries()) {
      const result = upsertLeadFromSignal(ctx, { dealer_id: dealer, identity: { platform_user_id: 'precedence-buyer', username: '客户' }, signal: { source_type: 'import', content: `想买i3 ${index}`, signal_at: ctx.clock.iso(), detection } });
      leadId = result.lead.id;
      ctx.db.run('UPDATE workflow_signal_hits SET is_new=? WHERE signal_id=?', flag, result.signal!.id);
    }
    const result = getTaskLeadResults(ctx, dealer, 'run_precedence');
    const expected = flags.includes(1) ? 'new' : flags.includes(null) ? 'unknown' : 'repeat';
    assert.deepEqual(result.new_lead_ids, expected === 'new' ? [leadId] : []);
    assert.deepEqual(result.repeated_lead_ids, expected === 'repeat' ? [leadId] : []);
    assert.equal(result.unattributed_count, expected === 'unknown' ? 1 : 0);
  }
});
