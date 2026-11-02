import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createRuntime } from '../../../src/app/bootstrap.ts';
import { loadConfig } from '../../../src/app/config.ts';
import { workspaceBuilt, workspaceData } from '../../../src/server/workspace-app.ts';
import { startServer } from '../../../src/server/app.ts';
import { loadDealerFixture, seedLead, seedAssignment, seedOutreach } from '../../helpers/fixtures.ts';

it('live workspace requires authentication, scopes records, and never exports connection secrets', async () => {
  const runtime = await createRuntime(loadConfig({ APP_ENV: 'test', DATABASE_PATH: ':memory:', CONSOLE_PASSWORD: 'test-password', SESSION_SECRET: 'workspace-test-secret-longer-than-32-chars', SCHEDULER_ENABLED: 'false', LOG_LEVEL: 'silent' }));
  loadDealerFixture(runtime.ctx);
  const account = runtime.ctx.db.table('xhs_accounts').findMany()[0]!;
  runtime.ctx.db.table('xhs_accounts').update(account.id, { mcp_endpoint_url: 'http://PRIVATE_ENDPOINT' });
  const server = await startServer(runtime, { host: '127.0.0.1', port: 0 });
  try {
    assert.equal((await fetch(server.url + '/api/workspace')).status, 401);
    assert.equal((await fetch(server.url + '/workspace', { redirect: 'manual' })).status, 303);
    const login = await fetch(server.url + '/login', { method:'POST', redirect:'manual', headers:{'content-type':'application/x-www-form-urlencoded','x-console-request':'1'}, body:new URLSearchParams({ name:'测试', password:'test-password', next:'/workspace' }).toString() });
    const headers = { cookie: login.headers.get('set-cookie')!.split(';')[0]! };
    const res = await fetch(server.url + '/api/workspace?dealer=' + account.dealer_id, { headers });
    assert.equal(res.status, 200);
    if (workspaceBuilt()) {
      const home = await fetch(server.url + '/workspace', { headers });
      const html = await home.text();
      assert.match(html, /id="root"/);
      const initial = html.match(/id="workspace-initial-data">([\s\S]*?)<\/script>/)?.[1];
      assert.ok(initial, 'initial data avoids removing the navigation during a second network request');
      assert.equal(JSON.parse(initial).live, true);
      assert.doesNotMatch(initial, /PRIVATE_ENDPOINT|mcp_auth_token|mcp_endpoint_url/);
      const asset = html.match(/src="([^"]+\.js)"/)?.[1];
      assert.ok(asset);
      assert.equal((await fetch(server.url + asset)).status, 200);
      assert.doesNotMatch(html, /snapshot-data/);
    }
    const payload = await res.json() as { live:boolean; dealer:{id:string}; accounts:{id:string}[]; posts:unknown[] };
    assert.equal(payload.live, true);
    assert.equal(payload.dealer.id, account.dealer_id);
    assert.deepEqual(payload.accounts.map(a=>a.id).sort(), runtime.ctx.db.table('xhs_accounts').findMany({dealer_id:account.dealer_id}).map(a=>a.id).sort());
    assert.doesNotMatch(JSON.stringify(payload), /PRIVATE_ENDPOINT|PRIVATE_TOKEN|mcp_auth_token|mcp_endpoint_url/);
    assert.equal((await fetch(server.url + '/api/workspace?dealer=missing', { headers })).status, 404);
    assert.equal(runtime.ctx.db.table('workflow_runs').count(), 0, 'reading workspace starts no workflows');
  } finally { await server.close(); await runtime.close(); }
});

 it('omits removed account instances from current resources while preserving historical rows', async () => {
  const runtime = await createRuntime(loadConfig({ APP_ENV: 'test', DATABASE_PATH: ':memory:', SCHEDULER_ENABLED: 'false', LOG_LEVEL: 'silent' }));
  try {
    loadDealerFixture(runtime.ctx);
    const account = runtime.ctx.db.table('xhs_accounts').findMany()[0]!;
    runtime.ctx.db.table('xhs_accounts').update(account.id, { removed_at: runtime.ctx.clock.iso(), status: 'disabled' });
    const data = workspaceData(runtime.ctx, account.dealer_id);
    assert.ok(!data.accounts.some(a => a.id === account.id));
    assert.ok(runtime.ctx.db.table('xhs_accounts').get(account.id), 'historical identity is retained');
    assert.ok(data.accounts.every(a => a.status !== undefined));
  } finally { await runtime.close(); }
});


it('enabled workspace HTTP projections show actual contact outcomes and historical unsent records without dispatch', async () => {
  const rt=await createRuntime(loadConfig({APP_ENV:'test',DATABASE_PATH:':memory:',SCHEDULER_ENABLED:'false',LOG_LEVEL:'silent'}));
  loadDealerFixture(rt.ctx);
  const account=rt.ctx.db.table('xhs_accounts').findMany()[0];
  const stageOnly=seedLead(rt.ctx,{dealer_id:account.dealer_id,platform_user_id:'http-stage-only',stage:'CONTACT_ACQUIRED'});
  const actual=seedLead(rt.ctx,{dealer_id:account.dealer_id,platform_user_id:'http-actual-contact',stage:'QUALIFIED'});
  rt.ctx.db.table('leads').update(actual.id,{contact:{phone:'13800138000',wechat:'http_wx'}});
  for(const lead of [stageOnly,actual]) {
    const assignment=seedAssignment(rt.ctx,{lead_id:lead.id,account_id:account.id});
    seedOutreach(rt.ctx,{lead_id:lead.id,account_id:account.id,assignment_id:assignment.id,status:'READY_FOR_REVIEW'});
  }
  rt.ctx.automaticMessaging={enabled:true,cutover_at:rt.ctx.clock.iso()};
  let sends=0;rt.ctx.xhs.sendMessage=async()=>{sends++;throw new Error('GET must never send');};
  const before=rt.ctx.db.table('audit_events').count();
  const server=await startServer(rt,{host:'127.0.0.1',port:0});
  try {
    const data=await (await fetch(server.url+'/api/workspace?dealer='+account.dealer_id)).json() as ReturnType<typeof workspaceData>;
    assert.equal(data.automatic_messaging,true);assert.deepEqual(data.contact_outcomes,{following:0,needs_human:0,captured:1,phone:1,wechat:1});
    assert.equal(data.pending_total,0);assert.ok(data.queue.every(q=>!['outreach','replies','send'].includes(q.id)||q.count===0));
    const contact=await (await fetch(server.url+'/conversations?dealer='+account.dealer_id+'&filter=contact')).text();
    assert.match(contact,/已留资<span>1<\/span>/);assert.match(contact,/手机 <strong>/);assert.match(contact,/微信 <strong>/);
    const thread=await (await fetch(server.url+'/conversations?dealer='+account.dealer_id+'&lead='+actual.id+'&filter=all&record=1')).text();
    assert.match(thread,/历史未发送 · 不会自动补发/);assert.doesNotMatch(thread,/data-outreach-action="(?:approve|send|copy|mark-sent)"/);
    assert.equal(sends,0);assert.equal(rt.ctx.db.table('audit_events').count(),before);
  } finally {await server.close();await rt.close();}
});
