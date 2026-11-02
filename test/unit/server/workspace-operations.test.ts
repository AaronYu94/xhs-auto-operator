import assert from 'node:assert/strict';
import { it } from 'node:test';
import { workspaceOperations } from '../../../src/server/workspace-operations.ts';
import { createTestContext } from '../../helpers/context.ts';
import { loadDealerFixture, dealerIdByKey, accountIdByPlatformId, seedLead, seedPublishedPost } from '../../helpers/fixtures.ts';
import type { WorkflowStatus } from '../../../src/core/types.ts';

it('operational evidence is dealer scoped, day scoped, and does not mutate business data', () => {
  const ctx = createTestContext({ now: '2026-09-11T17:00:00.000Z' });
  const fixture = loadDealerFixture(ctx);
  const dealerId = dealerIdByKey(fixture, 'hz-bmw');
  const other = dealerIdByKey(fixture, 'sh-bmw');
  const accountId = accountIdByPlatformId(fixture, 'xhs-hz-official');
  seedLead(ctx, { dealer_id: dealerId, platform_user_id: 'today', at: '2026-09-11T16:30:00.000Z' });
  seedLead(ctx, { dealer_id: dealerId, platform_user_id: 'yesterday', at: '2026-09-11T15:59:59.000Z' });
  seedLead(ctx, { dealer_id: other, platform_user_id: 'other', at: '2026-09-11T16:30:00.000Z' });
  seedPublishedPost(ctx, { dealer_id: dealerId, account_id: accountId, published_at: '2026-09-11T16:30:00.000Z' });
  const changes = ctx.db.get<{n:number}>('SELECT total_changes() AS n')!.n;
  const result = workspaceOperations(ctx, dealerId, false);
  assert.deepEqual(result.today, { date: '2026-09-12', leads_created: 1, content_created: 1, published: 1 });
  assert.equal(ctx.db.get<{n:number}>('SELECT total_changes() AS n')!.n, changes);
  assert.equal(result.scheduler_enabled, false);
  assert.equal(result.activity.length, 0);
  ctx.db.close();
});

it('only latest responsibility failures need review; blocked successful runs differ from idle skips', () => {
  const ctx = createTestContext();
  const fixture = loadDealerFixture(ctx);
  const dealerId = dealerIdByKey(fixture, 'hz-bmw');
  const other = dealerIdByKey(fixture, 'sh-bmw');
  const run = (id:string, workflow:string, status:WorkflowStatus, at:string, scope=dealerId) => ctx.db.run('INSERT INTO workflow_runs (id,workflow,dealer_id,trigger,status,started_at,finished_at,error) VALUES (?,?,?,\'manual\',?,?,?,?)', id, workflow, scope, status, at, status==='RUNNING'||status==='PENDING'?null:at, status==='FAILED'?'interrupted: process restarted':null);
  run('old-failure','lead_discovery','FAILED','2026-09-12T00:00:00.000Z');
  run('new-success','lead_discovery','SUCCEEDED','2026-09-12T01:00:00.000Z');
  ctx.db.run("INSERT INTO workflow_steps (id,run_id,step_key,seq,agent,skill,status,output) VALUES ('step-result','new-success','prepare_outreach',0,'test','test','SUCCEEDED',?)",JSON.stringify({prepared:35,by_status:{READY_FOR_REVIEW:3,BLOCKED:32}}));
  run('blocked','market_research','SUCCEEDED','2026-09-12T01:10:00.000Z');
  ctx.db.run("INSERT INTO workflow_steps (id,run_id,step_key,seq,agent,skill,status,output) VALUES ('step-blocked','blocked','discover',0,'test','test','SKIPPED',?)",JSON.stringify({skipped:true,reason:'search_feeds: context deadline exceeded'}));
  run('idle','signal_processing','SUCCEEDED','2026-09-12T01:20:00.000Z');
  ctx.db.run("INSERT INTO workflow_steps (id,run_id,step_key,seq,agent,skill,status,output) VALUES ('step-idle','idle','prepare_outreach',0,'test','test','SKIPPED',?)",JSON.stringify({skipped:true,idle:true,reason:'没有待生成私信的已分配线索'}));
  run('pending','content_publishing','PENDING','2026-09-12T01:30:00.000Z');
  run('other-failure','reply_processing','FAILED','2026-09-12T01:40:00.000Z',other);
  const result = workspaceOperations(ctx,dealerId,false);
  assert.deepEqual(result.attention.filter(a=>a.kind==='run').map(a=>a.id),['blocked']);
  assert.equal(result.activity.some(a=>a.id==='other-failure'),false);
  assert.equal(result.activity.find(a=>a.id==='new-success')?.summary,'35 条私信草稿 · 3 条待审核');
  assert.equal(result.activity.find(a=>a.id==='new-success')?.business_link?.label,'线索');
  assert.match(result.activity.find(a=>a.id==='new-success')?.business_link?.href??'',/^\/leads\?dealer=/);
  assert.equal(result.upcoming.find(r=>r.id==='pending')?.status,'pending');
  assert.ok(result.activity.find(a=>a.id==='idle')?.summary?.includes('没有待生成私信'));
  assert.ok(result.attention[0]!.href.includes(encodeURIComponent(dealerId)));
  ctx.db.close();
});

it('paused scheduling does not promise a next execution and links to actual schedule controls', () => {
  const ctx = createTestContext();
  const fixture = loadDealerFixture(ctx);
  const dealerId = dealerIdByKey(fixture, 'hz-bmw');
  ctx.db.run("INSERT INTO schedules (id,dealer_id,workflow,cron,enabled,created_at,last_run_at) VALUES ('schedule',?,'lead_discovery','every:30',1,?,?)",dealerId,ctx.clock.iso(),ctx.clock.iso());
  const paused = workspaceOperations(ctx,dealerId,false).upcoming.find(s=>s.id==='schedule')!;
  assert.equal(paused.status,'paused');
  assert.equal(paused.at,null);
  assert.match(paused.detail,/每 30 分钟/);
  assert.match(paused.href,/#schedule$/);
  const enabled = workspaceOperations(ctx,dealerId,true).upcoming.find(s=>s.id==='schedule')!;
  assert.equal(enabled.status,'scheduled');
  assert.equal(enabled.at,'2026-09-12T02:30:00.000Z');
  ctx.db.close();
});

it('account attention uses the same login-check freshness as the account inspector', () => {
  const ctx=createTestContext();
  const fixture=loadDealerFixture(ctx);
  const dealerId=dealerIdByKey(fixture,'hz-bmw');
  const accountId=accountIdByPlatformId(fixture,'xhs-hz-official');
  ctx.db.table('xhs_accounts').update(accountId,{auth_state:'requires_auth',auth_checked_at:ctx.clock.iso()});
  assert.match(workspaceOperations(ctx,dealerId,false).attention.find(a=>a.id===accountId)!.detail,/需要扫码登录/);
  ctx.db.table('xhs_accounts').update(accountId,{auth_checked_at:'2026-09-08T02:00:00.000Z'});
  assert.equal(workspaceOperations(ctx,dealerId,false).attention.find(a=>a.id===accountId), undefined);
  ctx.db.close();
});

it('workspace publishes the shared outcome and does not fabricate historical result counts', () => {
  const ctx = createTestContext();
  const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
  ctx.db.run("INSERT INTO workflow_runs (id,workflow,dealer_id,trigger,status,started_at) VALUES ('historical','lead_discovery',?,'manual','SUCCEEDED',?)", dealerId, ctx.clock.iso());
  ctx.db.run("INSERT INTO workflow_steps (id,run_id,step_key,seq,agent,skill,status,output) VALUES ('historical-step','historical','discover',0,'test','test','SUCCEEDED',?)", JSON.stringify({ runs: [{ status: 'SUCCEEDED' }] }));
  const activity = workspaceOperations(ctx, dealerId).activity[0]!;
  assert.equal(activity.outcome_label, '已完成');
  assert.equal(activity.summary, '结果未记录');
  ctx.db.close();
});

it('goal history retains outcomes beyond the twelve visible activity records', async () => {
  const { workspaceData } = await import('../../../src/server/workspace-app.ts');
  const ctx = createTestContext();
  try {
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    ctx.db.table('operator_goals').insert({ id: 'goal_history_test', dealer_id: dealerId, text: '寻找购车客户', spec: { type: 'lead_generation', models: [] }, status: 'active', plan: [], created_at: ctx.clock.iso(), updated_at: ctx.clock.iso() });
    for (let index = 0; index < 20; index++) {
      ctx.db.run("INSERT INTO workflow_runs (id,workflow,dealer_id,goal_id,trigger,status,started_at) VALUES (?,'lead_discovery',?,?,'manual','SUCCEEDED',?)", `history-${index}`, dealerId, index === 0 ? 'goal_history_test' : null, `2026-09-12T01:00:${String(index).padStart(2, '0')}.000Z`);
    }
    ctx.db.run("INSERT INTO workflow_steps (id,run_id,step_key,seq,agent,skill,status,output) VALUES ('history-blocked','history-0','discover',0,'test','test','SKIPPED',?)", JSON.stringify({ reason: 'REQUIRES_AUTH: not logged in on research' }));
    const data = workspaceData(ctx, dealerId);
    assert.equal(data.runs.length, 20);
    assert.equal(data.operations.activity.length, 12);
    assert.equal(data.operations.activity.some(run => run.id === 'history-0'), false);
    const goalRun = data.runs.find(run => run.goal_id === 'goal_history_test')!;
    assert.equal(goalRun.outcome, 'blocked');
    assert.equal(goalRun.outcome_label, '受阻');
  } finally { ctx.db.close(); }
});
