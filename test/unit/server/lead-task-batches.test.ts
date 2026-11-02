import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leadTaskBatches } from '../../../src/server/lead-task-batches.ts';
import { getTaskLeadResults } from '../../../src/server/lead-task-results.ts';
import { leadsPage } from '../../../src/server/pages/leads.ts';
import type { PageEnv } from '../../../src/server/pages/shell.ts';
import type { RequestContext } from '../../../src/server/http.ts';
import { createTestContext } from '../../helpers/context.ts';
import { dealerIdByKey, loadDealerFixture, seedLead } from '../../helpers/fixtures.ts';

function setup() {
  const ctx = createTestContext();
  const fixture = loadDealerFixture(ctx);
  const dealer = dealerIdByKey(fixture,'hz-bmw');
  const run = (id:string,workflow='lead_discovery',input:Record<string,unknown>={},dealerId=dealer) => ctx.db.table('workflow_runs').insert({id,dealer_id:dealerId,goal_id:null,workflow,trigger:'manual',status:'SUCCEEDED',input,output:{},error:null,resumed_from_run_id:null,started_at:ctx.clock.iso(),finished_at:ctx.clock.iso()});
  const render = (params:Record<string,string>={}) => String(leadsPage({runtime:{ctx,config:{warnings:[]}},options:{auth_enabled:true}} as unknown as PageEnv,{query:new URLSearchParams({dealer,...params}),req:{headers:{}},operator:'op'} as unknown as RequestContext).html);
  return {ctx,dealer,run,render};
}

test('task pages are bounded, acquisition includes empty goals, and maintenance is excluded',()=>{
  const {ctx,dealer,run}=setup();
  for(let i=0;i<12;i++) run(`task_${String(i).padStart(2,'0')}`);
  run('empty_goal','goal_execution',{goal_type:'lead_generation'});
  run('maintenance','account_health');
  const first=leadTaskBatches(ctx,dealer,new URLSearchParams());
  assert.equal(first.total,13); assert.equal(first.items.length,10);
  assert.ok(first.items.every(t=>t.customer_count===0));
  const second=leadTaskBatches(ctx,dealer,new URLSearchParams({task_offset:'10'}));
  assert.equal(second.items.length,3); assert.ok(second.items.some(t=>t.id==='empty_goal'));
  assert.ok(![...first.items,...second.items].some(t=>t.id==='maintenance'));
  assert.equal(leadTaskBatches(ctx,'another-dealer',new URLSearchParams()).total,0);
});

test('legacy touched membership counts deduplicate and exclude another dealer',()=>{
  const {ctx,dealer,run}=setup(); run('legacy');
  const own=seedLead(ctx,{dealer_id:dealer,platform_user_id:'own'});
  const otherDealer=ctx.db.table('dealers').findMany().find(d=>d.id!==dealer)!;
  const other=seedLead(ctx,{dealer_id:otherDealer.id,platform_user_id:'other'});
  ctx.db.table('workflow_steps').insert({id:'step_legacy',run_id:'legacy',step_key:'discover',seq:1,agent:'acquisition',skill:'lead-discovery',status:'SUCCEEDED',output:{leads_touched:[own.id,own.id,other.id]},error:null,attempts:1,started_at:ctx.clock.iso(),finished_at:ctx.clock.iso()});
  assert.deepEqual(getTaskLeadResults(ctx,dealer,'legacy').lead_ids,[own.id]);
  assert.equal(leadTaskBatches(ctx,dealer,new URLSearchParams()).items[0].customer_count,1);
});

test('default opens newest task inline, selection and collapse use GET, historic customers remain accessible',()=>{
  const {run,render,ctx,dealer}=setup(); run('a_old'); run('z_latest');
  seedLead(ctx,{dealer_id:dealer,platform_user_id:'historical-user'});
  const html=render();
  assert.match(html,/搜索任务/); assert.match(html,/name="workflow_run_id" value="z_latest"/);
  assert.match(html,/aria-expanded="true"/); assert.match(html,/collapsed=1/);
  assert.match(html,/全部客户（含历史来源）/); assert.doesNotMatch(html,/historical-user/);
  assert.match(render({workflow_run_id:'a_old'}),/name="workflow_run_id" value="a_old"/);
  assert.doesNotMatch(render({collapsed:'1'}),/class="lead-batch-results"/);
  assert.match(render({view:'all'}),/historical-user/);
});

test('task search is independent of customer predicates and empty tasks recover',()=>{
  const {run,render,ctx,dealer}=setup(); run('task_search');
  assert.equal(leadTaskBatches(ctx,dealer,new URLSearchParams({q:'nonexistent-customer'})).total,1);
  assert.equal(leadTaskBatches(ctx,dealer,new URLSearchParams({task_q:'nonexistent-task'})).total,0);
  assert.match(render({workflow_run_id:'task_search',q:'no-customer'}),/本次任务未关联客户/);
  assert.match(render({task_q:'missing'}),/历史客户仍可在/);
  assert.match(render({q:'legacy-customer'}),/aria-current="page">全部客户/);
});

test('true empty and blocked tasks give one conclusion with execution or repair action',()=>{
  const {run,render,ctx}=setup(); run('empty');
  const empty=render({workflow_run_id:'empty'});
  assert.equal((empty.match(/本次任务未关联客户。/g) ?? []).length,1);
  assert.doesNotMatch(empty,/本次任务没有符合当前筛选/);
  assert.match(empty,/查看执行记录<\/a>/);
  ctx.db.table('workflow_runs').update('empty',{status:'FAILED',error:'需要登录，请扫码'});
  const blocked=render({workflow_run_id:'empty'});
  assert.equal((blocked.match(/本次任务未关联客户。/g) ?? []).length,1);
  assert.doesNotMatch(blocked,/本次任务没有符合当前筛选/);
  assert.match(blocked,/检查账号连接<\/a>/);
});

test('a nonempty task filtered to zero customers offers filtering recovery',()=>{
  const {run,render,ctx,dealer}=setup(); run('filtered');
  const lead=seedLead(ctx,{dealer_id:dealer,platform_user_id:'task-buyer'});
  ctx.db.table('workflow_steps').insert({id:'step_filter',run_id:'filtered',step_key:'discover',seq:1,agent:'acquisition',skill:'lead-discovery',status:'SUCCEEDED',output:{leads_touched:[lead.id]},error:null,attempts:1,started_at:ctx.clock.iso(),finished_at:ctx.clock.iso()});
  const html=render({workflow_run_id:'filtered',q:'no-match'});
  assert.doesNotMatch(html,/本次任务未关联客户。/);
  assert.match(html,/本次任务没有符合当前筛选的客户。可清除筛选/);
  assert.match(html,/aria-current="page">搜索任务/);
  assert.match(html,/\.lead-view-nav a\[aria-current="page"\]/);
});

test('legacy closed-only scope stays all customers; task navigation clears dependent scope',()=>{
  const {run,render}=setup();
  for(let i=0;i<12;i++) run(`page_${i}`);
  const legacy=render({closed:'1'});
  assert.match(legacy,/aria-current="page">全部客户/);
  const html=render({workflow_run_id:'page_9',search_term:'stale',offset:'50',contact:'phone',closed:'1'});
  const page=html.match(/href="([^"]*)">下一页任务<\/a>/)![1].replaceAll('&amp;','&');
  const query=new URL(page,'http://test').searchParams;
  assert.equal(query.get('task_offset'),'10');
  assert.equal(query.get('contact'),'phone'); assert.equal(query.get('closed'),'1');
  for(const key of ['workflow_run_id','goal_id','search_term','offset']) assert.equal(query.has(key),false,key);
});

test('task name search matches the actual acquisition title shown in task headers',()=>{
  const {run,ctx,dealer}=setup(); run('named');
  const shown=leadTaskBatches(ctx,dealer,new URLSearchParams()).items[0].title;
  assert.equal(leadTaskBatches(ctx,dealer,new URLSearchParams({task_q:shown})).total,1);
  assert.equal(leadTaskBatches(ctx,dealer,new URLSearchParams({task_q:'%'})).total,0,'search escapes LIKE syntax');
});
