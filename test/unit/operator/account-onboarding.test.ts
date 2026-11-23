import { deleteDealer } from '../../../src/operator/onboarding.ts';
import { learnAccountVoice } from '../../../src/skills/content/account-voice/index.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createTestContext } from '../../helpers/context.ts';
import { loadDealerFixture, dealerIdByKey } from '../../helpers/fixtures.ts';
import { beginAccountOnboarding, getAccountOnboarding, confirmAccountOnboarding, cancelAccountOnboarding, cleanAccountOnboarding } from '../../../src/operator/account-onboarding.ts';
import { hasAccountDuty, setAccountDuties, requireAccountDuty } from '../../../src/operator/account-duties.ts';
import { updateWorker } from '../../../src/operator/workers.ts';
import type { XhsVisibleLoginJob, XhsLoginStatus } from '../../../src/providers/xhs/types.ts';
import { startAccountInstance } from '../../../src/skills/operations/account-sessions/index.ts';

function setup() {
  const ctx = createTestContext();
  const dealer = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
  const jobs = new Map<string, XhsVisibleLoginJob>();
  let userId = '0123456789abcdef01234567';
  let loggedIn = true;
  let logoutOk = true;
  const profile = { nickname: '真实昵称', red_id: '123456', avatar_url: null, bio: '', ip_location: null, follows: 1, fans: 2, liked_and_collected: 3, notes: [] };
  ctx.xhs = { ...ctx.xhs, name: 'test', mode: 'live', auth: {
    instancePool: { list: () => [1,2,3].map(i => ({instance:'slot'+i,url:'http://127.0.0.1:'+ (18560+i)+'/mcp'})) },
    status: async () => ({ ok: true, data: { logged_in: loggedIn, username: profile.nickname, platform_user_id: userId, red_id: profile.red_id, profile, detail: 'verified', endpoint_label: 'test' } as XhsLoginStatus }),
    logout: async () => logoutOk ? ({ ok: true, data: { detail: 'cleared' } }) : ({ ok: false, status: 'UNAVAILABLE', reason: 'offline', retryable: true }),
    loginQrcode: async () => ({ ok: false, status: 'UNAVAILABLE', reason: 'unused', retryable: false }),
    visibleLogin: {
      windowHere: false,
      start: async id => { const job: XhsVisibleLoginJob = {state:'running',instance:id!,started_at:ctx.clock.iso(),finished_at:null,expires_at: new Date(ctx.clock.now().getTime()+300000).toISOString(),detail:'waiting',qr:null};jobs.set(id!,job);return {ok:true,data:job}; },
      status: id => jobs.get(id!) ?? null,
    },
  } };
  return {ctx,dealer,jobs,profile,setId:(id:string)=>{userId=id;},setLogin:(value:boolean)=>{loggedIn=value;},setLogout:(value:boolean)=>{logoutOk=value;}};
}
async function verified(s: ReturnType<typeof setup>, source?:string) {
  const draft=await beginAccountOnboarding(s.ctx,s.dealer,'op',source);
  s.jobs.get(draft.id)!.state='succeeded';
  await getAccountOnboarding(s.ctx,draft.id,'op');
  return draft.id;
}
const confirmBody={salesperson_name:'负责人',duties:['content']};

describe('scan-first account binding',()=>{
  it('reports identity verification immediately while a single background probe runs',async()=>{
    const s=setup();const draft=await beginAccountOnboarding(s.ctx,s.dealer,'op');s.jobs.get(draft.id)!.state='succeeded';
    const status=s.ctx.xhs.auth!.status;let release!:()=>void;let calls=0;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    s.ctx.xhs.auth!.status=async(...args)=>{calls++;await gate;return status(...args);};
    const first=await getAccountOnboarding(s.ctx,draft.id,'op',true);
    assert.ok('phase' in first && first.phase==='verifying');
    await getAccountOnboarding(s.ctx,draft.id,'op',true);assert.equal(calls,1);
    release();await new Promise(resolve=>setImmediate(resolve));
    const last=await getAccountOnboarding(s.ctx,draft.id,'op',true);assert.equal(last.state,'verified');
  });
  it('surfaces background identity errors without unhandled rejection and allows retry',async()=>{
    const s=setup();const draft=await beginAccountOnboarding(s.ctx,s.dealer,'op');s.jobs.get(draft.id)!.state='succeeded';s.setId('');
    await getAccountOnboarding(s.ctx,draft.id,'op',true);await new Promise(resolve=>setImmediate(resolve));
    await assert.rejects(getAccountOnboarding(s.ctx,draft.id,'op',true),/完整/);
    s.setId('0123456789abcdef01234567');await getAccountOnboarding(s.ctx,draft.id,'op',true);await new Promise(resolve=>setImmediate(resolve));
    assert.equal((await getAccountOnboarding(s.ctx,draft.id,'op',true)).state,'verified');
  });
  it('creates no managed account until real identity is verified and confirmed; confirmation is idempotent',async()=>{
    const s=setup();const before=s.ctx.db.table('xhs_accounts').count();
    const id=await verified(s);
    assert.equal(s.ctx.db.table('xhs_accounts').count(),before);
    const account=await confirmAccountOnboarding(s.ctx,id,confirmBody,'op');
    assert.equal(account.nickname,'真实昵称');assert.equal(account.platform_user_id,'0123456789abcdef01234567');assert.deepEqual(account.duties,['content']);
    assert.equal(account.outreach_approval_policy,'REVIEW_REQUIRED');
    assert.equal((await confirmAccountOnboarding(s.ctx,id,confirmBody,'op')).id,account.id);
    assert.equal(s.ctx.db.table('xhs_accounts').count(),before+1);
  });
  it('reserves distinct environments for concurrent users and protects them from legacy preparation',async()=>{
    const s=setup();const [a,b]=await Promise.all([beginAccountOnboarding(s.ctx,s.dealer,'one'),beginAccountOnboarding(s.ctx,s.dealer,'two')]);
    const rows=s.ctx.db.all<{endpoint:string}>('SELECT endpoint FROM account_onboarding');assert.equal(new Set(rows.map(r=>r.endpoint)).size,2);
    assert.notEqual(a.id,b.id);
    const old=s.ctx.db.table('xhs_accounts').findMany({dealer_id:s.dealer})[0]!;
    const bound=await startAccountInstance(s.ctx,old.id,'op');assert.ok(!rows.some(r=>r.endpoint===bound.instance.url));
  });
  it('requires actor ownership and a verified identity',async()=>{
    const s=setup();const a=await beginAccountOnboarding(s.ctx,s.dealer,'op');
    await assert.rejects(getAccountOnboarding(s.ctx,a.id,'other'),/not found/);
    await assert.rejects(confirmAccountOnboarding(s.ctx,a.id,confirmBody,'op'),/先完成/);
    s.jobs.get(a.id)!.state='succeeded';s.setId('');
    await assert.rejects(getAccountOnboarding(s.ctx,a.id,'op'),/完整/);
  });
  it('blocks duplicate identity without adding rows',async()=>{
    const s=setup();const old=s.ctx.db.table('xhs_accounts').findMany({dealer_id:s.dealer})[0]!;
    s.ctx.db.table('xhs_accounts').update(old.id,{platform_user_id:'0123456789abcdef01234567'});
    const a=await beginAccountOnboarding(s.ctx,s.dealer,'op');s.jobs.get(a.id)!.state='succeeded';
    await assert.rejects(getAccountOnboarding(s.ctx,a.id,'op'),/已绑定/);
  });
  it('refuses a changed identity at confirmation',async()=>{
    const s=setup();const id=await verified(s);s.setId('ffffffffffffffffffffffff');
    await assert.rejects(confirmAccountOnboarding(s.ctx,id,confirmBody,'op'),/身份已变化/);
  });
  it('cancels without releasing a running session; releases only after logout succeeds',async()=>{
    const s=setup();const id=(await beginAccountOnboarding(s.ctx,s.dealer,'op')).id;
    await cancelAccountOnboarding(s.ctx,id,'op');
    assert.ok(s.ctx.db.get<{endpoint:string}>('SELECT endpoint FROM account_onboarding WHERE id = ?',id)?.endpoint);
    s.jobs.get(id)!.state='succeeded';s.setLogout(false);await cleanAccountOnboarding(s.ctx);
    assert.ok(s.ctx.db.get<{endpoint:string}>('SELECT endpoint FROM account_onboarding WHERE id = ?',id)?.endpoint);
    s.setLogout(true);await cleanAccountOnboarding(s.ctx);
    assert.equal(s.ctx.db.get<{endpoint:string}>('SELECT endpoint FROM account_onboarding WHERE id = ?',id)?.endpoint,null);
    await assert.rejects(confirmAccountOnboarding(s.ctx,id,confirmBody,'op'),/已结束/);
  });
  it('expires unconfirmed identity and reports interrupted helper after restart',async()=>{
    const s=setup();const id=await verified(s);s.ctx.clock.advance({minutes:16});
    await assert.rejects(confirmAccountOnboarding(s.ctx,id,confirmBody,'op'),/已结束/);
    const t=setup();const a=await beginAccountOnboarding(t.ctx,t.dealer,'op');t.jobs.clear();
    await assert.rejects(getAccountOnboarding(t.ctx,a.id,'op'),/重启/);
  });
  it('forks persona configuration but not account identity, voice evidence or business history',async()=>{
    const s=setup();const old=s.ctx.db.table('xhs_accounts').findMany({dealer_id:s.dealer})[0]!;
    const persona=s.ctx.db.table('account_personas').findOne({account_id:old.id})!;
    const before=s.ctx.db.table('leads').count();const oldSnapshot=s.ctx.db.table('xhs_accounts').require(old.id);
    const id=await verified(s,old.id);const account=await confirmAccountOnboarding(s.ctx,id,confirmBody,'op');
    assert.equal(account.forked_from_account_id,old.id);assert.notEqual(account.platform_account_id,old.platform_account_id);
    assert.equal(s.ctx.db.table('account_personas').findOne({account_id:account.id})!.tone,persona.tone);
    assert.equal(s.ctx.db.table('leads').count(),before);assert.deepEqual(s.ctx.db.table('xhs_accounts').require(old.id),oldSnapshot);
    assert.equal(s.ctx.db.table('account_voice_profiles').count({account_id:account.id}),0);
  });
  it('legacy duties are validated metadata and create a paused worker',async()=>{
    const s=setup();const id=await verified(s);const a=await confirmAccountOnboarding(s.ctx,id,{...confirmBody,duties:[]},'op');
    assert.equal(hasAccountDuty(s.ctx,a.id,'content'),true);assert.throws(()=>requireAccountDuty(s.ctx,a.id,'sales'),/销售跟进/);
    assert.equal(s.ctx.db.table('workers').require(`wrk_legacy_${a.id}`).status,'paused');
    assert.throws(()=>setAccountDuties(s.ctx,a.id,['made_up'],'op'),/有效/);
    setAccountDuties(s.ctx,a.id,['sales'],'op');assert.equal(hasAccountDuty(s.ctx,a.id,'sales'),false);assert.equal(hasAccountDuty(s.ctx,a.id,'content'),true);
    updateWorker(s.ctx,`wrk_legacy_${a.id}`,{status:'active'},'op');
    assert.doesNotThrow(()=>requireAccountDuty(s.ctx,a.id,'sales'));
  });
  it('confirms fresh identity without account-level duties',async()=>{
    const s=setup();const id=await verified(s);const a=await confirmAccountOnboarding(s.ctx,id,{salesperson_name:'负责人'},'op');
    assert.equal(a.duties,null);assert.equal(a.auth_state,'authenticated');assert.equal(s.ctx.db.table('workers').count(),0);
  });
  it('serializes cleanup before releasing an environment for reuse', async()=>{
    const s=setup();const id=await verified(s);s.ctx.clock.advance({minutes:16});
    let calls=0;let done!:()=>void;const gate=new Promise<void>(resolve=>{done=resolve;});
    s.ctx.xhs.auth!.logout=async()=>{calls++;await gate;return {ok:true,data:{detail:'cleared'}};};
    const first=cleanAccountOnboarding(s.ctx);const second=cleanAccountOnboarding(s.ctx);
    await new Promise(r=>setImmediate(r));assert.equal(calls,1);assert.ok(s.ctx.db.get<{endpoint:string}>('SELECT endpoint FROM account_onboarding WHERE id = ?',id)?.endpoint);
    done();await Promise.all([first,second]);assert.equal(s.ctx.db.get<{endpoint:string}>('SELECT endpoint FROM account_onboarding WHERE id = ?',id)?.endpoint,null);
  });
  it('cancelled attempts do not break existing empty-store deletion',async()=>{
    const s=setup();const id=await verified(s);await cancelAccountOnboarding(s.ctx,id,'op');
    assert.doesNotThrow(()=>deleteDealer(s.ctx,s.dealer,'op'));
    assert.ok(s.ctx.db.get('SELECT id FROM account_onboarding WHERE id = ?',id),'reservation history survives store deletion');
  });
  it('enforces worker duty at the direct voice-learning entry point',async()=>{
    const s=setup();const id=await verified(s);const a=await confirmAccountOnboarding(s.ctx,id,{...confirmBody,duties:[]},'op');
    const scoped={...s.ctx,workerScope:{workerId:'test',accountId:a.id,dealerId:s.dealer,assert(){throw new Error('Worker 未获内容职责');}}};
    await assert.rejects(learnAccountVoice(scoped,a.id,'op'),/Worker/);
  });

  it('never resurrects an attempt cancelled while preparation is awaiting logout',async()=>{
    const s=setup();let done!:()=>void;const gate=new Promise<void>(resolve=>{done=resolve;});
    s.ctx.xhs.auth!.logout=async()=>{await gate;return {ok:true,data:{detail:'cleared'}};};
    const pending=beginAccountOnboarding(s.ctx,s.dealer,'op');
    await new Promise(resolve=>setImmediate(resolve));
    const id=s.ctx.db.get<{id:string}>('SELECT id FROM account_onboarding')!.id;
    const rejected=assert.rejects(pending,/已结束/);
    const cancelled=cancelAccountOnboarding(s.ctx,id,'op');done();
    await rejected;await cancelled;
    assert.equal(s.ctx.db.get<{state:string}>('SELECT state FROM account_onboarding WHERE id = ?',id)!.state,'cancelled');
    assert.equal(s.jobs.size,0,'cancelled preparation never opens a window');
  });
  it('recovers an abandoned cleanup claim after its isolation grace period',async()=>{
    const s=setup();const id=await verified(s);
    s.ctx.db.run("UPDATE account_onboarding SET state = 'cleaning' WHERE id = ?",id);
    await cleanAccountOnboarding(s.ctx);assert.ok(s.ctx.db.get<{endpoint:string}>('SELECT endpoint FROM account_onboarding WHERE id = ?',id)?.endpoint);
    s.ctx.clock.advance({minutes:31});await cleanAccountOnboarding(s.ctx);
    assert.equal(s.ctx.db.get<{endpoint:string}>('SELECT endpoint FROM account_onboarding WHERE id = ?',id)?.endpoint,null);
  });

});

it('replaces the previous attempt across sites without mixing reservations',async()=>{
  const s=setup();const existing=s.ctx.xhs.auth!.instancePool!.list();
  s.ctx.xhs.auth!.instancePool!.list=()=>[...existing,{instance:'rednote1',url:'http://127.0.0.1:18600/mcp',site:'rednote'}];
  const a=await beginAccountOnboarding(s.ctx,s.dealer,'rednote-user',undefined,'rednote');
  assert.equal('site' in a && a.site,'rednote');
  assert.equal(s.ctx.db.get<{endpoint:string}>('SELECT endpoint FROM account_onboarding WHERE id=?',a.id)!.endpoint,'http://127.0.0.1:18600/mcp');
  s.ctx.xhs.auth!.visibleLogin!.cancel=async id=>{s.jobs.get(id)!.state='failed';return {ok:true,data:{detail:'stopped'}};};
  const replacement=await beginAccountOnboarding(s.ctx,s.dealer,'rednote-user');
  assert.notEqual(replacement.id,a.id);
  assert.equal(s.ctx.db.get<{state:string}>('SELECT state FROM account_onboarding WHERE id=?',a.id)!.state,'cancelled');
  await assert.rejects(getAccountOnboarding(s.ctx,a.id,'rednote-user'),{ code: 'onboarding_replaced' });
  const b=await beginAccountOnboarding(s.ctx,s.dealer,'mainland-user');
  assert.equal('site' in b && b.site,'mainland');
  await assert.rejects(beginAccountOnboarding(s.ctx,s.dealer,'invalid',undefined,'evil' as any),/请选择/);
});
it('does not fall back to mainland when no Rednote environment exists',async()=>{
 const s=setup();await assert.rejects(beginAccountOnboarding(s.ctx,s.dealer,'op',undefined,'rednote'),/空闲/);
 assert.equal(s.ctx.db.all('SELECT * FROM account_onboarding').length,0);
});

it('serializes repeated starts and does not let a late close cancel the replacement',async()=>{
 const s=setup();s.ctx.xhs.auth!.visibleLogin!.cancel=async id=>{s.jobs.get(id)!.state='failed';return {ok:true,data:{detail:'stopped'}};};
 const [a,b]=await Promise.all([beginAccountOnboarding(s.ctx,s.dealer,'op'),beginAccountOnboarding(s.ctx,s.dealer,'op')]);
 assert.notEqual(a.id,b.id);await cancelAccountOnboarding(s.ctx,a.id,'op');
 assert.equal((await getAccountOnboarding(s.ctx,b.id,'op')).state,'scanning');
 assert.equal(s.jobs.get(b.id)!.state,'running');
});
it('does not reuse a session when helper cancellation has not been acknowledged',async()=>{
 const s=setup();const a=await beginAccountOnboarding(s.ctx,s.dealer,'op');
 s.ctx.xhs.auth!.visibleLogin!.cancel=async()=>({ok:false,status:'UNAVAILABLE',reason:'still stopping',retryable:true});
 await assert.rejects(beginAccountOnboarding(s.ctx,s.dealer,'op'),/关闭上一次/);
 assert.equal(s.ctx.db.all('SELECT * FROM account_onboarding').length,1);
 await assert.rejects(getAccountOnboarding(s.ctx,a.id,'op'),{ code: 'onboarding_replaced' });
});

it('waits for an existing cleanup before reusing its endpoint',async()=>{
 const s=setup();const old=await beginAccountOnboarding(s.ctx,s.dealer,'op');s.jobs.get(old.id)!.state='failed';
 let release!:()=>void;let calls=0;const gate=new Promise<void>(r=>{release=r;});
 s.ctx.xhs.auth!.logout=async()=>{calls++;if(calls===1)await gate;return {ok:true,data:{detail:'cleared'}};};
 s.ctx.db.run("UPDATE account_onboarding SET state='cancelled' WHERE id=?",old.id);
 const cancelled=cleanAccountOnboarding(s.ctx);await new Promise(r=>setImmediate(r));
 const next=beginAccountOnboarding(s.ctx,s.dealer,'op');await new Promise(r=>setImmediate(r));
 assert.equal(calls,1);assert.equal(s.ctx.db.all('SELECT * FROM account_onboarding').length,1);
 release();await cancelled;const replacement=await next;
 assert.notEqual(replacement.id,old.id);assert.equal(calls,2,'one old cleanup and one fresh preparation, never concurrent old cleanup');
});

it('replays one request ID without creating or logging out another attempt',async()=>{
  const s=setup();const key='bind_00000000-0000-4000-8000-000000000001';
  const [a,b]=await Promise.all([beginAccountOnboarding(s.ctx,s.dealer,'op',undefined,'mainland',key),beginAccountOnboarding(s.ctx,s.dealer,'op',undefined,'mainland',key)]);
  assert.equal(a.id,b.id);assert.equal(s.jobs.size,1);
  await assert.rejects(beginAccountOnboarding(s.ctx,s.dealer,'other',undefined,'mainland',key),{code:'request_conflict'});
  await assert.rejects(beginAccountOnboarding(s.ctx,s.dealer,'op',undefined,'rednote',key),{code:'request_conflict'});
});
it('cannot revive a replaced attempt through a late retry of its request ID',async()=>{
  const s=setup();s.ctx.xhs.auth!.visibleLogin!.cancel=async id=>{s.jobs.get(id!)!.state='failed';return {ok:true,data:{detail:'stopped'}};};
  const key='bind_00000000-0000-4000-8000-000000000002';await beginAccountOnboarding(s.ctx,s.dealer,'op',undefined,'mainland',key);
  const next=await beginAccountOnboarding(s.ctx,s.dealer,'op');
  await assert.rejects(beginAccountOnboarding(s.ctx,s.dealer,'op',undefined,'mainland',key),{code:'onboarding_replaced'});
  assert.equal((await getAccountOnboarding(s.ctx,next.id,'op')).state,'scanning');
});

it('binds on lightweight verified identity and only queues note loading',async()=>{
 const s=setup();let identities=0;const status=s.ctx.xhs.auth!.status;
 s.ctx.xhs.auth!.identity=async id=>{identities++;return status(id)};
 s.ctx.xhs.auth!.status=async()=>{throw new Error('full profile must not block binding')};
 const id=await verified(s);const account=await confirmAccountOnboarding(s.ctx,id,confirmBody,'op');
 assert.equal(identities,2);assert.equal(account.platform_user_id,'0123456789abcdef01234567');
 const job=s.ctx.db.get<{state:string}>('SELECT state FROM account_profile_sync WHERE account_id=?',account.id);
 assert.equal(job?.state,'queued');
});
