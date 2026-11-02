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

test('per-hit search snapshots distinguish repeated queries and scope evidence before pagination', () => {
  const { ctx, dealer, run } = setup();
  run('first'); run('second'); run('historical');
  const queries = ['杭州i3现车', 'i3落地价', 'i3优惠', '白色现车'];
  for (const [i,text] of queries.entries()) ctx.db.run(`INSERT INTO search_queries (id,dealer_id,text,query_class,brand,model,location,priority,status,parent_query_id,created_at,updated_at) VALUES (?,?,?,'direct_model','BMW','i3',NULL,1,'active',NULL,?,?)`, `q${i}`,dealer,text,ctx.clock.iso(),ctx.clock.iso());
  const input = { dealer_id:dealer, identity:{platform_user_id:'search-buyer',username:'查价客户'},signal:{source_type:'import' as const,content:'请问i3落地多少',signal_at:ctx.clock.iso(),query_id:'q0',detection} };
  ctx.runId='first'; const first=upsertLeadFromSignal(ctx,input);
  ctx.runId='second'; upsertLeadFromSignal(ctx,{...input,signal:{...input.signal,query_id:'q1'}});
  upsertLeadFromSignal(ctx,{...input,signal:{...input.signal,query_id:'q2'}});
  const secondSignal=upsertLeadFromSignal(ctx,{...input,signal:{...input.signal,content:'白色这周有现车吗',query_id:'q3',detection:{...detection,evidence:[{code:'inventory_intent',label:'本次现车询问',quote:'有现车吗'}]}}});
  ctx.runId='historical'; upsertLeadFromSignal(ctx,{...input,signal:{...input.signal,query_id:null}});
  const q={dealer_id:dealer,filters:{},limit:1,offset:0};
  const scoped=leadInbox(ctx,{...q,workflow_run_id:'second',search_term:queries[1]})[0];
  assert.equal(scoped.lead_id,first.lead.id);
  assert.ok(scoped.origins.every(o=>o.workflow_run_id==='second' && o.query_text===queries[1]));
  assert.equal(leadInbox(ctx,{...q,workflow_run_id:'second',search_term:queries[0]}).length,0);
  const historical=leadInbox(ctx,{...q,workflow_run_id:'historical'})[0];
  assert.equal(historical.origins[0].query_text,null,'never borrow the first task query');
  assert.equal(leadInbox(ctx,{...q,workflow_run_id:'second',search_term:queries[2]})[0].origins.length,1,'multiple queries for one signal survive');
  const counts={total:0};
  assert.equal(leadInbox(ctx,{...q,search_term:queries[1],offset:1},counts).length,0);
  assert.equal(counts.total,1,'distinct customer count is computed before offset');
  assert.equal(ctx.db.table('lead_signals').require(first.signal!.id).query_id,'q0','first-touch source is untouched');
  const matching=leadInbox(ctx,{...q,workflow_run_id:'second',search_term:queries[3]})[0];
  assert.equal(matching.original_signal,'白色这周有现车吗');
  assert.deepEqual(matching.intent_chips,['本次现车询问']);
  const foreignDealer=ctx.db.table('dealers').findMany().find(d=>d.id!==dealer)!.id;
  assert.throws(()=>leadInbox(ctx,{...q,dealer_id:foreignDealer,workflow_run_id:'second'}));
  assert.equal(leadInbox(ctx,{...q,dealer_id:foreignDealer,search_term:queries[1]}).length,0);
  assert.ok(secondSignal.signal);
});
