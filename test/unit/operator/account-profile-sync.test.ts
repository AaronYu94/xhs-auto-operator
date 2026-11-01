import {it} from 'node:test';
import assert from 'node:assert/strict';
import {createTestContext} from '../../helpers/context.ts';
import {loadDealerFixture} from '../../helpers/fixtures.ts';
import {queueAccountNotes,syncNextAccountNotes,accountNotesStatus,startAccountNotesSync} from '../../../src/operator/account-profile-sync.ts';
function setup(){
 const ctx=createTestContext();loadDealerFixture(ctx);const a=ctx.db.table('xhs_accounts').findMany({})[0];
 ctx.db.table('xhs_accounts').update(a.id,{platform_user_id:'own-id',mcp_endpoint_url:'http://127.0.0.1:18061/mcp'});
 const profile={nickname:'Owner',red_id:'123',avatar_url:null,bio:'',ip_location:null,follows:null,fans:null,liked_and_collected:null,notes:[]};
 ctx.xhs={...ctx.xhs,auth:{status:async()=>({ok:true,data:{logged_in:true,username:'Owner',platform_user_id:'own-id',red_id:'123',profile,detail:'read',endpoint_label:'test'}}),loginQrcode:async()=>({ok:false,status:'UNAVAILABLE',reason:'unused',retryable:false})}};
 return {ctx,id:a.id,profile};
}
it('queues notes without reading them and completes zero-note profiles in background',async()=>{
 const {ctx,id}=setup();queueAccountNotes(ctx,id);assert.equal(accountNotesStatus(ctx,id).state,'queued');
 await syncNextAccountNotes(ctx);assert.equal(accountNotesStatus(ctx,id).state,'succeeded');assert.equal(accountNotesStatus(ctx,id).count,0);
});
it('coalesces concurrent background ticks and rejects stale identity results',async()=>{
 const {ctx,id}=setup();queueAccountNotes(ctx,id);let release!:()=>void;let calls=0;const original=ctx.xhs.auth!.status;
 ctx.xhs.auth!.status=async(...args)=>{calls++;await new Promise<void>(r=>release=r);return original(...args);};
 const a=syncNextAccountNotes(ctx);const b=syncNextAccountNotes(ctx);assert.equal(calls,1);
 ctx.db.table('xhs_accounts').update(id,{platform_user_id:'changed'});release();await Promise.all([a,b]);
 assert.notEqual(accountNotesStatus(ctx,id).state,'succeeded');assert.equal(ctx.db.table('xhs_accounts').require(id).platform_profile,null);
});
it('bounds failures, preserves binding, and recovers interrupted readonly jobs',async()=>{
 const {ctx,id}=setup();queueAccountNotes(ctx,id);ctx.xhs.auth!.status=async()=>({ok:false,status:'UNAVAILABLE',reason:'offline',retryable:true});
 for(let n=0;n<3;n++){await syncNextAccountNotes(ctx);ctx.db.run("UPDATE account_profile_sync SET updated_at='2000-01-01T00:00:00Z' WHERE account_id=?",id);}
 assert.equal(accountNotesStatus(ctx,id).state,'failed');assert.equal(ctx.db.table('xhs_accounts').require(id).platform_user_id,'own-id');
 ctx.db.run("UPDATE account_profile_sync SET state='running',attempts=1 WHERE account_id=?",id);
 const stop=startAccountNotesSync(ctx);await stop();assert.equal(accountNotesStatus(ctx,id).state,'queued');
});
