import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext } from '../../helpers/context.ts';
import { loadDealerFixture, dealerIdByKey, seedLead as baseSeedLead, seedAppointment } from '../../helpers/fixtures.ts';
import { contactDelivery, deliverContacts, csvCell } from '../../../src/skills/operations/crm/contact-delivery.ts';
import { contactResultsPage, appointmentOutcome } from '../../../src/server/pages/contact-results.ts';
import { Router, type RequestContext } from '../../../src/server/http.ts';
import { registerLeadRoutes } from '../../../src/server/api/leads.ts';
import type { ServerRuntime } from '../../../src/server/runtime.ts';
import type { PageEnv } from '../../../src/server/pages/shell.ts';

function seedLead(ctx: ReturnType<typeof createTestContext>, input: Parameters<typeof baseSeedLead>[1] & { contact?: {phone?:string;wechat?:string}; username?:string }) {
 const {contact,username,...base}=input;const lead=baseSeedLead(ctx,base);
 return ctx.db.table('leads').update(lead.id,{...(contact?{contact}:{}),...(username?{username}:{})});
}
it('batches are atomic, scoped, revision checked, and do not change contacts or platform ownership', () => {
 const ctx=createTestContext();try{
 const fixture=loadDealerFixture(ctx);const dealer=dealerIdByKey(fixture,'hz-bmw');
 const a=seedLead(ctx,{dealer_id:dealer,platform_user_id:'delivery-a',contact:{wechat:'test_wx'}});
 const b=seedLead(ctx,{dealer_id:dealer,platform_user_id:'delivery-b',contact:{phone:'13800138000'}});
 const noContact=seedLead(ctx,{dealer_id:dealer,platform_user_id:'delivery-none'});
 assert.throws(()=>deliverContacts(ctx,dealer,[{id:a.id,revision:0},{id:noContact.id,revision:0}],'assign','张销售','operator:测试'));
 assert.equal(contactDelivery(ctx,a.id),null);
 assert.equal(deliverContacts(ctx,dealer,[{id:a.id,revision:0},{id:b.id,revision:0}],'assign','张销售','operator:测试'),2);
 assert.throws(()=>deliverContacts(ctx,dealer,[{id:a.id,revision:0}],'accept','','operator:测试'));
 deliverContacts(ctx,dealer,[{id:a.id,revision:1}],'accept','','operator:测试');
 assert.ok(contactDelivery(ctx,a.id)?.accepted_at);assert.equal(contactDelivery(ctx,b.id)?.accepted_at,null);
 assert.deepEqual(ctx.db.table('leads').require(a.id).contact,a.contact);
 assert.equal(ctx.db.table('lead_assignments').count(),0);
 assert.throws(()=>deliverContacts(ctx,'other',[{id:a.id,revision:2}],'reopen','','operator:测试'));
 deliverContacts(ctx,dealer,[{id:a.id,revision:2}],'reopen','','operator:测试');assert.equal(contactDelivery(ctx,a.id)?.accepted_at,null);
 }finally{ctx.db.close();}
});
it('default result page shows actual captured contacts without a chat desk, escapes values, filters and paginates',()=>{
 const ctx=createTestContext();try{
 const fixture=loadDealerFixture(ctx);const id=dealerIdByKey(fixture,'hz-bmw'),dealer=ctx.db.table('dealers').require(id);
 seedLead(ctx,{dealer_id:id,platform_user_id:'stage-only',username:'stage-only',stage:'CONTACT_ACQUIRED'});
 for(let i=0;i<52;i++)seedLead(ctx,{dealer_id:id,platform_user_id:'contact-'+i,username:'<客户>'+i,contact:{wechat:'wx_'+i}});
 const env={runtime:{ctx,config:{warnings:[]}},options:{auth_enabled:true}} as unknown as PageEnv;
 const rc={query:new URLSearchParams({dealer:id}),req:{headers:{}},operator:'op'} as unknown as RequestContext;
 const before=ctx.db.table('audit_events').count();const html=String(contactResultsPage(env,rc,dealer,[dealer]).html);
 assert.match(html,/获客结果/);assert.match(html,/已留资<span>52/);assert.equal((html.match(/data-contact-row/g)||[]).length,50);
 assert.doesNotMatch(html,/stage-only|im-compose|im-thread|<客户>/);assert.match(html,/&lt;客户&gt;/);assert.match(html,/aria-expanded="false"/);assert.match(html,/page=2/);
 rc.query.set('q','wx_51');const filtered=String(contactResultsPage(env,rc,dealer,[dealer]).html);assert.equal((filtered.match(/data-contact-row/g)||[]).length,1);
 assert.equal(ctx.db.table('audit_events').count(),before);
 }finally{ctx.db.close();}
});
it('proposed appointments never display confirmed booking',()=>{
 const ctx=createTestContext();try{const fixture=loadDealerFixture(ctx);const dealer=dealerIdByKey(fixture,'hz-bmw');const lead=seedLead(ctx,{dealer_id:dealer,platform_user_id:'appointment-contact'});const account=ctx.db.table('xhs_accounts').findMany({dealer_id:dealer})[0];
 const appt=seedAppointment(ctx,{dealer_id:dealer,lead_id:lead.id,account_id:account.id,status:'proposed'});
 assert.equal(appointmentOutcome(ctx,lead.id),'试驾意向 · 待确认时间');ctx.db.table('appointments').update(appt.id,{status:'confirmed'});assert.equal(appointmentOutcome(ctx,lead.id),'预约已确认');
 }finally{ctx.db.close();}
});
it('export API refuses foreign/uncollected leads and escapes spreadsheet formulas',async()=>{
 const ctx=createTestContext();try{const fixture=loadDealerFixture(ctx);const dealer=dealerIdByKey(fixture,'hz-bmw');const lead=seedLead(ctx,{dealer_id:dealer,platform_user_id:'csv-contact',username:'=HYPERLINK("bad")',contact:{wechat:'test_wx'}});
 const router=new Router();registerLeadRoutes(router,{ctx} as unknown as ServerRuntime);const route=router.match('POST','/api/contact-results/batch');assert.equal(route.kind,'found');if(route.kind!=='found')return;
 const body={dealer_id:dealer,action:'export',items:[{id:lead.id,revision:0}]};const rc={actor:'operator:测试',json:async()=>body} as unknown as RequestContext;
 const reply=await route.route.handler(rc);assert.match((reply.json as {csv:string}).csv,/'=HYPERLINK/);assert.equal(csvCell('\t=evil'),'"\'\t=evil"');
 body.dealer_id=Object.values(fixture.dealer_ids).find(id=>id!==dealer)!;await assert.rejects(()=>Promise.resolve(route.route.handler(rc)));
 }finally{ctx.db.close();}
});

it('captured and accepted customers retain visible suppression and next action outside the optional summary',()=>{
 const ctx=createTestContext();try{const fixture=loadDealerFixture(ctx);const id=dealerIdByKey(fixture,'hz-bmw'),dealer=ctx.db.table('dealers').require(id);
 const lead=seedLead(ctx,{dealer_id:id,platform_user_id:'suppressed-contact',suppressed:true,contact:{wechat:'wx_test'}});
 deliverContacts(ctx,id,[{id:lead.id,revision:0}],'accept','','operator:销售');
 const env={runtime:{ctx,config:{warnings:[]}},options:{auth_enabled:true}} as unknown as PageEnv;
 const rc={query:new URLSearchParams({dealer:id}),req:{headers:{}},operator:'op'} as unknown as RequestContext;
 const html=String(contactResultsPage(env,rc,dealer,[dealer]).html).split('<tr id="summary-')[0];
 assert.match(html,/已接手/);assert.match(html,/勿扰 · 请勿主动联系/);
 }finally{ctx.db.close();}
});
