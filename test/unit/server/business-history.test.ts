import assert from 'node:assert/strict';
import { it } from 'node:test';
import { businessHistory } from '../../../src/server/business-history.ts';
import { createTestContext } from '../../helpers/context.ts';
import { loadDealerFixture, dealerIdByKey } from '../../helpers/fixtures.ts';

it('filters every dealer run before totals and pagination, beyond 500 recent rows', () => {
  const ctx = createTestContext();
  const fixture = loadDealerFixture(ctx);
  const dealer = dealerIdByKey(fixture,'hz-bmw');
  const other = dealerIdByKey(fixture,'sh-bmw');
  const run = (id: string, workflow: string, at: string, scope = dealer) => ctx.db.run("INSERT INTO workflow_runs (id,workflow,dealer_id,trigger,status,started_at,finished_at) VALUES (?,?,?,'manual','SUCCEEDED',?,?)",id,workflow,scope,at,at);
  for(let i=0;i<510;i++) run(`recent-${i}`,'lead_discovery','2026-09-12T02:00:00.000Z');
  for(let i=0;i<3;i++) {
    run(`old-${i}`,'market_research','2026-09-11T16:00:00.000Z');
    ctx.db.run("INSERT INTO workflow_steps (id,run_id,step_key,seq,agent,skill,status,output) VALUES (?,?,'discover',0,'test','test','SKIPPED',?)",`blocked-${i}`,`old-${i}`,JSON.stringify({skipped:true,reason:'search_feeds: context deadline exceeded'}));
  }
  run('foreign','market_research','2026-09-11T16:00:00.000Z',other);
  const q = new URLSearchParams({business_type:'research',outcome:'blocked',needs_attention:'1',from:'2026-09-12',to:'2026-09-12',limit:'2',offset:'1'});
  const page = businessHistory(ctx,dealer,q);
  assert.equal(page.total,3);
  assert.deepEqual(page.items.map(r=>r.id),['old-1','old-0']);
  q.set('offset','4');assert.equal(businessHistory(ctx,dealer,q).items.length,0);
  q.set('from','2026-09-13');q.set('to','2026-09-13');assert.equal(businessHistory(ctx,dealer,q).total,0);
  for(const [key,value] of [['business_type','bogus'],['outcome','SUCCEEDED'],['needs_attention','yes'],['from','2026-02-30'],['limit','0']]) assert.throws(()=>businessHistory(ctx,dealer,new URLSearchParams({[key]:value})));
  assert.throws(()=>businessHistory(ctx,'missing'));
  ctx.db.close();
});

it('local start dates use the store timezone including DST and exclude next midnight', () => {
  const ctx = createTestContext();
  const fixture = loadDealerFixture(ctx); const dealer = dealerIdByKey(fixture,'hz-bmw');
  const d = ctx.db.table('dealers').get(dealer)!;
  ctx.db.table('dealers').update(dealer,{settings:{...d.settings,timezone:'America/New_York'}});
  for(const [id,at] of [['before','2026-11-01T03:59:59.000Z'],['start','2026-11-01T04:00:00.000Z'],['end','2026-11-02T04:59:59.000Z'],['after','2026-11-02T05:00:00.000Z']]) ctx.db.run("INSERT INTO workflow_runs (id,workflow,dealer_id,trigger,status,started_at) VALUES (?,'market_research',?,'manual','SUCCEEDED',?)",id,dealer,at);
  assert.deepEqual(businessHistory(ctx,dealer,new URLSearchParams({from:'2026-11-01',to:'2026-11-01'})).items.map(r=>r.id),['end','start']);
  ctx.db.close();
});

it('classifies persisted goal intent and distinguishes completed zero, blocked zero and partial work', () => {
  const ctx = createTestContext();const fixture=loadDealerFixture(ctx);const dealer=dealerIdByKey(fixture,'hz-bmw');
  for(const [id,type] of [['zero','lead_generation'],['blocked','content_campaign'],['partial','daily_operations'],['unknown','daily_operations']]) ctx.db.run("INSERT INTO workflow_runs (id,workflow,dealer_id,trigger,status,input,started_at) VALUES (?,'goal_execution',?,'manual','SUCCEEDED',?,?)",id,dealer,JSON.stringify({goal_type:type}),ctx.clock.iso());
  const step=(id:string,run:string,key:string,status:string,output:unknown)=>ctx.db.run("INSERT INTO workflow_steps (id,run_id,step_key,seq,agent,skill,status,output) VALUES (?,?,?,0,'test','test',?,?)",id,run,key,status,JSON.stringify(output));
  step('zero-step','zero','discover','SUCCEEDED',{runs:[{status:'SUCCEEDED',posts_discovered:0,qualified:0}]});
  step('blocked-step','blocked','publish_due','SKIPPED',{skipped:true,reason:'需要登录后才能继续'});
  step('partial-ok','partial','discover','SUCCEEDED',{runs:[{status:'SUCCEEDED',posts_discovered:1,qualified:0},{status:'FAILED',error:'search_feeds timeout'}]});
  const history=businessHistory(ctx,dealer);
  assert.equal(history.items.find(r=>r.id==='zero')?.outcome,'completed');
  assert.equal(history.items.find(r=>r.id==='zero')?.needs_attention,false);
  assert.equal(history.items.find(r=>r.id==='blocked')?.business_type,'content');
  assert.equal(history.items.find(r=>r.id==='blocked')?.outcome,'blocked');
  assert.equal(history.items.find(r=>r.id==='partial')?.outcome,'partial');
  assert.equal(history.items.find(r=>r.id==='partial')?.business_type,'prospecting');
  assert.equal(history.items.find(r=>r.id==='unknown')?.business_type,'operations');
  ctx.db.close();
});
