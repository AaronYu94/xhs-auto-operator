import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext } from '../../helpers/context.ts';
import { loadDealerFixture, dealerIdByKey, seedLead as baseSeedLead, seedAppointment } from '../../helpers/fixtures.ts';
import { contactDelivery, deliverContacts, csvCell } from '../../../src/skills/operations/crm/contact-delivery.ts';
import { accountsPage } from '../../../src/server/pages/accounts.ts';
import { pollInbox, processInboundMessage } from '../../../src/skills/sales/conversation/index.ts';
import { createWorld, seedSignalLead, setDealerSetting } from '../outreach/helpers.ts';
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

it('shows account-specific inbox recovery without hiding captured contacts or showing blocked work as active', async () => {
  const w = createWorld({ receive_messages: true });
  const { ctx } = w;
  try {
    const platformId = 'xhs-hz-sales-wang';
    const accountId = w.account(platformId);
    const other = w.account('xhs-hz-sales-li');
    ctx.automaticMessaging = { enabled: true, cutover_at: '2026-09-12T01:59:59.000Z' };
    setDealerSetting(w, { min_outreach_interval_minutes: 0 });
    ctx.db.table('xhs_accounts').update(accountId, { duties: ['sales'], nickname: '<待登录销售>', auth_state: 'authenticated', auth_checked_at: ctx.clock.iso() });
    ctx.db.table('xhs_accounts').update(other, { duties: ['sales'], nickname: '另一销售' });
    const lead = seedSignalLead(w, { user: 'pending-results', owner: platformId });
    ctx.db.table('leads').update(lead.id, { username: '待回复客户' });
    await processInboundMessage(ctx, {
      account_id: accountId, platform_user_id: lead.platform_user_id, content: '35L现在什么价？',
      source: 'provider', provider_message_id: 'pending-results-inbound',
    }, { deferAutomaticDispatch: true });
    seedLead(ctx, { dealer_id: w.dealerId, platform_user_id: 'captured-results', contact: { wechat: 'captured_wx' } });
    ctx.xhs.listInboundMessages = async id => id === accountId
      ? { ok: false, status: 'REQUIRES_AUTH', reason: 'SECRET diagnostic' }
      : { ok: false, status: 'REQUIRES_REVIEW', failure_kind: 'session_challenge', reason: 'SECRET challenge' };
    await pollInbox(ctx, accountId);
    await pollInbox(ctx, other);
    const dealer = ctx.db.table('dealers').require(w.dealerId);
    const env = { runtime: { ctx, config: { warnings: [] } }, options: { auth_enabled: true } } as unknown as PageEnv;
    const rc = { query: new URLSearchParams({ dealer: w.dealerId, filter: 'all' }), req: { headers: {} }, operator: 'op' } as unknown as RequestContext;
    const html = String(contactResultsPage(env, rc, dealer, [dealer]).html);
    assert.match(html, /&lt;待登录销售&gt;.*需要重新扫码登录/);
    assert.ok(html.includes('#account-' + accountId));
    assert.match(html, /另一销售.*需要完成小红书安全验证/);
    assert.match(html, /待回复客户[\s\S]*跟进已暂停/);
    assert.match(html, /captured_wx/);
    assert.doesNotMatch(html, /自动跟进中|SECRET|REQUIRES_AUTH|REQUIRES_REVIEW/);

    rc.query.set('account_id', accountId);
    const filtered = String(contactResultsPage(env, rc, dealer, [dealer]).html);
    assert.match(filtered, /前往扫码登录/);
    assert.doesNotMatch(filtered, /前往安全验证/);
    const accountPage = String(accountsPage(env, rc).html);
    assert.match(accountPage, /需要重新扫码登录，登录后会继续读取私信/);
    assert.match(accountPage, /需要完成小红书安全验证/);
    assert.doesNotMatch(accountPage, /SECRET|REQUIRES_AUTH|REQUIRES_REVIEW/);
  } finally { ctx.db.close(); }
});
