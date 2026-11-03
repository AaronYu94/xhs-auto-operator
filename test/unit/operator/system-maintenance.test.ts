import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext } from '../../helpers/context.ts';
import { loadDealerFixture, seedPublishedPost } from '../../helpers/fixtures.ts';
import { checkNextAccount, maintenanceJob, reconcileNextPublication } from '../../../src/operator/system-maintenance.ts';
import { syncAccountAuth } from '../../../src/skills/operations/account-sessions/index.ts';
import { workQueue } from '../../../src/server/work-queue.ts';
import type { XhsProvider } from '../../../src/providers/xhs/types.ts';
function setup() {
  const ctx = createTestContext(); loadDealerFixture(ctx);
  const a = ctx.db.table('xhs_accounts').findMany()[0]!;
  for (const other of ctx.db.table('xhs_accounts').findMany()) if (other.id !== a.id) ctx.db.table('xhs_accounts').update(other.id, { status: 'paused' });
  ctx.db.table('xhs_accounts').update(a.id, { platform_user_id: 'verified-owner', auth_state: 'authenticated', auth_checked_at: null });
  let calls = 0, unavailable = false;
  const provider = ctx.xhs;
  const profile = { nickname: 'test', red_id: null, avatar_url: null, bio: null, ip_location: null, follows: null, fans: null, liked_and_collected: null, notes: [] as {platform_note_id:string;title:string;url:string;cover_url:null;liked_count:null;collected_count:null;comment_count:null}[] };
  const status = async () => { calls++; return unavailable ? { ok: false as const, status: 'UNAVAILABLE' as const, reason: 'network timeout' } : { ok: true as const, data: { logged_in: true, username: 'test', platform_user_id: 'verified-owner', red_id: null, profile, detail: 'verified', endpoint_label: 'account' } }; };
  Object.assign(ctx, { xhs: { ...provider, mode: 'live', capabilities: provider.capabilities.bind(provider), auth: {status, profile: status}, publishNote: () => { throw new Error('must never publish'); }, sendMessage: () => { throw new Error('must never send'); } } as unknown as XhsProvider });
  return { ctx, a, profile, calls: () => calls, unavailable: () => { unavailable = true; } };
}
it('background checks deduplicate, back off on network failures and never label them as logged out', async () => {
  const {ctx,a,calls,unavailable} = setup();
  await Promise.all([syncAccountAuth(ctx,a.id), syncAccountAuth(ctx,a.id)]);
  assert.equal(calls(),1);
  ctx.clock.advance({minutes:6}); unavailable();
  await checkNextAccount(ctx);
  assert.equal(ctx.db.table('xhs_accounts').require(a.id).auth_state,'unknown');
  assert.equal(maintenanceJob(ctx,'auth:'+a.id)?.state,'retrying');
  const n=calls(); await checkNextAccount(ctx); assert.equal(calls(),n);
  ctx.clock.advance({minutes:2}); await checkNextAccount(ctx);
  assert.equal(calls(), n + 1, 'the declared retry is not delayed by the manual-check quiet period');
  ctx.db.close();
});
it('unknown publication is hidden during automatic verification and reconciles only exact own-account evidence', async () => {
  const {ctx,a,profile}=setup();
  const p=seedPublishedPost(ctx,{dealer_id:a.dealer_id,account_id:a.id});
  ctx.db.table('posts').update(p.id,{status:'READY_TO_PUBLISH',platform_note_id:null,title:'Exact title',body:'Exact body',published_at:null});
  ctx.audit.event({actor:'test',action:'post.ready_to_publish',entity_type:'post',entity_id:p.id,details:{outcome_unknown:true}});
  assert.equal(workQueue(ctx,a.dealer_id).find(c=>c.id==='publish')!.count,0);
  profile.notes.push({platform_note_id:'abcdef123456',title:'Exact title',url:'',cover_url:null,liked_count:null,collected_count:null,comment_count:null});
  Object.assign(ctx.xhs,{getNote:async()=>({ok:true,data:{author:{platform_user_id:'verified-owner'},title:'Exact title',content:'Exact body',published_at:ctx.clock.iso()}})});
  await reconcileNextPublication(ctx);
  assert.equal(ctx.db.table('posts').require(p.id).status,'PUBLISHED');
  assert.equal(ctx.db.table('posts').require(p.id).platform_note_id,'abcdef123456');
  assert.equal(maintenanceJob(ctx,'publish:'+p.id)?.state,'succeeded');
  ctx.db.close();
});
it('unmatched results require human help only after three successful reads and never trigger a repost', async () => {
  const {ctx,a}=setup();
  const p=seedPublishedPost(ctx,{dealer_id:a.dealer_id,account_id:a.id});
  ctx.db.table('posts').update(p.id,{status:'READY_TO_PUBLISH',platform_note_id:null});
  ctx.audit.event({actor:'test',action:'post.ready_to_publish',entity_type:'post',entity_id:p.id,details:{outcome_unknown:true}});
  for(let i=0;i<3;i++){await reconcileNextPublication(ctx);ctx.clock.advance({minutes:5});}
  assert.equal(maintenanceJob(ctx,'publish:'+p.id)?.state,'human');
  assert.equal(ctx.db.table('posts').require(p.id).status,'READY_TO_PUBLISH');
  assert.equal(workQueue(ctx,a.dealer_id).find(c=>c.id==='publish')!.count,1);
  ctx.db.close();
});
