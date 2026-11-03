import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createWorld, seedSignalLead, setDealerSetting } from '../outreach/helpers.ts';
import { prepareOutreach } from '../../../src/skills/sales/outreach/index.ts';
import { processInboundMessage } from '../../../src/skills/sales/conversation/index.ts';
import { automaticMessageEligibility } from '../../../src/skills/sales/automatic-messages.ts';
import { conversationsPage } from '../../../src/server/pages/conversations.ts';
import { leadDetailPage } from '../../../src/server/pages/leads.ts';
import { messageQueue } from '../../../src/server/message-queue.ts';
import { workQueue, navCounts } from '../../../src/server/work-queue.ts';
import { workspaceData } from '../../../src/server/workspace-app.ts';
import { roviSummary } from '../../../src/server/rovi.ts';
import { inlineFor } from '../../../src/server/work-queue-inline.ts';
import { replyState } from '../../../src/server/pages/reply-state.ts';
import { automaticMessageView } from '../../../src/server/automatic-message-state.ts';
import { DM_SEND_UNKNOWN_MARK } from '../../../src/providers/xhs/dm-send.ts';
import type { PageEnv } from '../../../src/server/pages/shell.ts';
import type { RequestContext } from '../../../src/server/http.ts';

const WANG='xhs-hz-sales-wang';
function setup() {
  const w=createWorld({send_messages:true,receive_messages:true});
  const accountId=w.account(WANG);
  w.ctx.db.table('xhs_accounts').update(accountId,{duties:['sales']});
  setDealerSetting(w,{min_outreach_interval_minutes:0,daily_outreach_limit:100,max_ai_conversation_turns:30});
  return {...w,accountId};
}
function enable(w:ReturnType<typeof setup>) { w.ctx.automaticMessaging={enabled:true,cutover_at:'2026-09-12T01:59:59.000Z'}; }
function render(w:ReturnType<typeof setup>, query:Record<string,string>={}, leadId?:string) {
  const env={runtime:{ctx:w.ctx,config:{warnings:[]}},options:{auth_enabled:true}} as unknown as PageEnv;
  const rc={query:new URLSearchParams({dealer:w.dealerId,...(query.lead ? {record:'1'} : {}),...query}),params:leadId?{id:leadId}:{},req:{headers:{}},operator:'op'} as unknown as RequestContext;
  return String((leadId?leadDetailPage:conversationsPage)(env,rc).html);
}
async function draft(w:ReturnType<typeof setup>,user:string) {
  const lead=seedSignalLead(w,{user,owner:WANG});
  const outreach=await prepareOutreach(w.ctx,lead.id);
  return {lead,outreach};
}
const NO_MANUAL=/data-(?:outreach|conversation)-action="(?:approve|send|mark-sent)"|data-batch-|data-reply-copy|data-reply-paste|data-action="copy"|data-url="\/api\/(?:outreach|messages)\/[^" ]+\/(?:approve|send|mark-sent)"/;

it('automatic desk defaults to outcomes and actual contact fields, independent of stage or score',async()=>{
  const w=setup();
  try {
    const stageOnly=await draft(w,'stage-only');
    const actual=await draft(w,'actual-contact');
    w.ctx.db.table('leads').update(stageOnly.lead.id,{stage:'CONTACT_ACQUIRED',score:100});
    w.ctx.db.table('leads').update(actual.lead.id,{stage:'QUALIFIED',contact:{wechat:'actual_wx_123'}});
    enable(w);
    const html=render(w);
    assert.match(html,/filter=contact[^"]*" aria-current="page">已留资<span>1<\/span>/);
    assert.match(html,/已留资<span>1<\/span>/);
    assert.doesNotMatch(html,/批量审核|通过并复制/);
    const contact=render(w,{filter:'contact'});
    assert.match(contact,/actual-contact/);assert.doesNotMatch(contact,/cr-name[^>]*>[^<]*stage-only/);
    assert.match(contact,/微信 <strong>actual_wx_123/);assert.doesNotMatch(contact,/手机 <strong>/);
    const following=render(w,{filter:'following'});
    assert.match(following,/cr-name[^>]*>[^<]*stage-only/);
    assert.doesNotMatch(following,/cr-name[^>]*>[^<]*actual-contact/);
    const workspace=workspaceData(w.ctx,w.dealerId);
    assert.deepEqual(workspace.contact_outcomes,{following:1,needs_human:1,captured:1,phone:0,wechat:1});
  } finally {w.ctx.db.close();}
});

it('eligible automatic outreach and replies stay read-only on every active surface and outside human queues',async()=>{
  const w=setup();
  try {
    const {lead,outreach}=await draft(w,'automatic-readonly');enable(w);
    seedSignalLead(w,{user:'automatic-reply-readonly',owner:WANG});
    const response=await processInboundMessage(w.ctx,{account_id:w.accountId,platform_user_id:'automatic-reply-readonly',content:'35L现在什么价？',source:'provider',provider_message_id:'console-inbound'}, {deferAutomaticDispatch:true});
    assert.equal(automaticMessageEligibility(w.ctx,{kind:'reply',id:response.reply_draft!.id}).status,'eligible');
    assert.equal(automaticMessageEligibility(w.ctx,{kind:'outreach',id:outreach.id}).status,'eligible');
    const before={audit:w.ctx.db.table('audit_events').count(),sent:w.sim.sentMessages().length,messages:w.ctx.db.table('conversation_messages').findMany()};
    for(const [leadId,kind] of [[lead.id,'outreach'],[response.lead.id,'reply']] as const) {
      const thread=render(w,{lead:leadId,filter:'all'});
      assert.match(thread,/自动跟进中 · 待发送/);assert.doesNotMatch(thread,NO_MANUAL);
      assert.doesNotMatch(render(w,{},leadId),NO_MANUAL);
      assert.equal(inlineFor(w.ctx,kind==='reply'?'replies':'outreach',kind==='reply'?response.reply_draft!.id:outreach.id),null);
    }
    const queued=messageQueue(w.ctx,lead.dealer_id);
    assert.equal(queued.filter(m=>m.bucket==='following').length,2);
    assert.ok(workQueue(w.ctx,lead.dealer_id).every(c=>c.count===0));
    assert.equal(roviSummary(w.ctx,lead.dealer_id).pending_total,0);
    assert.equal(navCounts(w.ctx,lead.dealer_id).conversations,0);
    const data=workspaceData(w.ctx,lead.dealer_id);
    assert.equal(data.pending_total,0);assert.equal(data.automatic_messaging,true);
    assert.equal(w.ctx.db.table('audit_events').count(),before.audit,'render never activates or dispatches');
    assert.equal(w.sim.sentMessages().length,before.sent);
    assert.deepEqual(w.ctx.db.table('conversation_messages').findMany(),before.messages);
  } finally {w.ctx.db.close();}
});

it('excluded backlog is explicitly historical, never an automatic promise or approval request; disabling restores legacy',async()=>{
  const w=setup();
  try {
    const {lead,outreach}=await draft(w,'historical-unsent');
    w.ctx.automaticMessaging={enabled:true,cutover_at:w.ctx.clock.iso()};
    assert.equal(messageQueue(w.ctx,lead.dealer_id).find(m=>m.id===outreach.id)?.bucket,'historical');
    const html=render(w,{lead:lead.id,filter:'all'});
    assert.match(html,/历史未发送 · 不会自动补发/);assert.doesNotMatch(html,NO_MANUAL);
    assert.doesNotMatch(render(w,{},lead.id),NO_MANUAL);
    assert.equal(roviSummary(w.ctx,lead.dealer_id).pending_total,0);
    assert.doesNotMatch(render(w,{filter:'following'}),/cr-name[^>]*>[^<]*historical-unsent/);
    w.ctx.automaticMessaging.enabled=false;
    assert.equal(messageQueue(w.ctx,lead.dealer_id).find(m=>m.id===outreach.id)?.bucket,'review');
    assert.match(render(w,{lead:lead.id}),/通过并复制/);
    assert.equal(roviSummary(w.ctx,lead.dealer_id).pending_total,1);
  } finally {w.ctx.db.close();}
});

it('unavailable remains honest unsent follow-up; policy exceptions and unknown outcomes remain actionable without internals',async()=>{
  const w=setup();
  try {
    const {lead,outreach}=await draft(w,'unavailable-message');enable(w);
    w.ctx.db.table('outreach').update(outreach.id,{capability_status:'UNAVAILABLE'});
    let html=render(w,{lead:lead.id,filter:'all'});
    assert.match(html,/等待发送能力 · 未提交/);assert.doesNotMatch(html,NO_MANUAL);
    assert.equal(roviSummary(w.ctx,lead.dealer_id).pending_total,0);
    w.ctx.db.table('xhs_accounts').update(w.accountId,{outreach_approval_policy:'DISABLED'});
    html=render(w,{lead:lead.id,filter:'needs_human'});
    assert.match(html,/需要人工跟进/);assert.doesNotMatch(html,/DISABLED|REQUIRES_AUTH|UNAVAILABLE/);
    assert.equal(roviSummary(w.ctx,lead.dealer_id).pending_total,1);
    w.ctx.db.table('outreach').update(outreach.id,{status:'APPROVED',blocked_reason:DM_SEND_UNKNOWN_MARK});
    html=render(w,{lead:lead.id,filter:'needs_human'});
    assert.match(html,/发送结果待核实/);assert.match(html,/data-outreach-action="mark-sent"/);
    assert.doesNotMatch(html,/data-outreach-action="(?:approve|send|copy)"/);
    assert.equal(messageQueue(w.ctx,lead.dealer_id).find(m=>m.id===outreach.id)?.bucket,'needs_human');
  } finally {w.ctx.db.close();}
});

it('automatic retry and in-progress replies never expose manual-send controls; unknown reply still reconciles',async()=>{
  const w=setup();
  try {
    enable(w);
    const response=await processInboundMessage(w.ctx,{account_id:w.accountId,platform_user_id:'attempt-console',content:'35L现在什么价？',source:'provider',provider_message_id:'attempt-console'}, {deferAutomaticDispatch:true});
    const id=response.reply_draft!.id;
    assert.equal(replyState(w.ctx,id).canSend,false);
    const event=(action:string,details:Record<string,unknown>)=>w.ctx.audit.event({actor:'machine:automatic-messaging',action,entity_type:'conversation_message',entity_id:id,details});
    event('reply.send_failed',{retryable:true,status:'UNAVAILABLE'});
    assert.doesNotMatch(render(w,{lead:response.lead.id}),NO_MANUAL);
    event('reply.send_started',{});
    assert.match(render(w,{lead:response.lead.id}),/正在发送 · 等待结果/);
    assert.doesNotMatch(render(w,{lead:response.lead.id}),NO_MANUAL);
    assert.equal(roviSummary(w.ctx,response.lead.dealer_id).pending_total,0);
    event('reply.send_failed',{status:'REQUIRES_REVIEW'});
    const unknown=render(w,{lead:response.lead.id});
    assert.match(unknown,/data-conversation-action="mark-sent"/);
    assert.doesNotMatch(unknown,/data-conversation-action="(?:approve|send)"|data-reply-copy|data-reply-paste/);
    assert.equal(roviSummary(w.ctx,response.lead.dealer_id).pending_total,1);
    event('reply.send_failed',{retryable:true,status:'UNAVAILABLE'});
    const current=w.ctx.db.table('conversations').require(response.conversation.id);
    w.ctx.db.table('conversations').update(current.id,{memory:{...current.memory!,version:current.memory!.version+1}});
    assert.equal(automaticMessageView(w.ctx,{kind:'reply',id})?.bucket,'historical');
    assert.match(render(w,{lead:response.lead.id}),/已被新消息替代 · 未发送/);
  } finally {w.ctx.db.close();}
});

it('workspace pending follow-up count matches the linked tab, including captured replies and excluding sent-only customers',async()=>{
  const w=setup();
  try {
    const sentOnly=await draft(w,'sent-only-customer');
    w.ctx.db.table('outreach').update(sentOnly.outreach.id,{status:'SENT_MANUALLY',sent_at:w.ctx.clock.iso(),sent_by:'operator:test'});
    seedSignalLead(w,{user:'captured-pending-reply',owner:WANG});
    enable(w);
    const response=await processInboundMessage(w.ctx,{account_id:w.accountId,platform_user_id:'captured-pending-reply',content:'35L现在什么价？',source:'provider',provider_message_id:'captured-pending'}, {deferAutomaticDispatch:true});
    w.ctx.db.table('leads').update(response.lead.id,{contact:{wechat:'existing_customer_wx',phone:'13800138000'}});
    assert.equal(automaticMessageEligibility(w.ctx,{kind:'reply',id:response.reply_draft!.id}).status,'eligible');
    const data=workspaceData(w.ctx,w.dealerId);
    const destination=render(w,{filter:'following'});
    assert.equal(data.contact_outcomes.following,1);
    assert.match(destination,/待自动跟进<span>1<\/span>/);
    assert.match(destination,/cr-name[^>]*>[^<]*captured-pending-reply/);
    assert.doesNotMatch(destination,/cr-name[^>]*>[^<]*sent-only-customer/);
    assert.match(destination,/手机 <strong>/);assert.match(destination,/微信 <strong>/);
    const contact=render(w,{filter:'contact'});
    assert.match(contact,/cr-name[^>]*>[^<]*captured-pending-reply/,'captured customers retain their outcome while a new answer waits');
    w.ctx.db.table('conversation_messages').update(response.reply_draft!.id,{status:'sent_manually',sent_by:'operator:test'});
    assert.equal(workspaceData(w.ctx,w.dealerId).contact_outcomes.following,0);
    assert.match(render(w,{filter:'following'}),/待自动跟进<span>0<\/span>/);
    assert.doesNotMatch(render(w,{filter:'following'}),/data-conversation-person/);
  } finally {w.ctx.db.close();}
});

it('one knowledge handoff counts once across workspace, Rovi and navigation, while unknown delivery remains independently actionable',async()=>{
  const w=setup();
  try {
    seedSignalLead(w,{user:'one-knowledge-handoff',owner:WANG});enable(w);
    const response=await processInboundMessage(w.ctx,{account_id:w.accountId,platform_user_id:'one-knowledge-handoff',content:'i3的官方质保是什么？',source:'provider',provider_message_id:'one-handoff'}, {deferAutomaticDispatch:true});
    assert.equal(w.ctx.db.table('conversations').require(response.conversation.id).needs_human,true);
    assert.equal(automaticMessageView(w.ctx,{kind:'reply',id:response.reply_draft!.id})?.bucket,'needs_human');
    const assertCounts=(expected:number,uncertain:number)=>{
      const queue=workQueue(w.ctx,w.dealerId);
      assert.equal(queue.find(q=>q.id==='handoff')?.count,1);
      assert.equal(queue.find(q=>q.id==='uncertain')?.count,uncertain);
      assert.deepEqual(workQueue(w.ctx,w.dealerId,false).map(q=>[q.id,q.count]),queue.map(q=>[q.id,q.count]));
      assert.equal(roviSummary(w.ctx,w.dealerId).pending_total,expected);
      assert.equal(navCounts(w.ctx,w.dealerId).conversations,expected);
      const data=workspaceData(w.ctx,w.dealerId);
      assert.equal(data.pending_total,expected);assert.equal(data.contact_outcomes.needs_human,1);
      return queue;
    };
    assertCounts(1,0);
    w.ctx.audit.event({actor:'machine:automatic-messaging',action:'reply.send_failed',entity_type:'conversation_message',entity_id:response.reply_draft!.id,details:{status:'REQUIRES_REVIEW'}});
    const queue=assertCounts(2,1);
    assert.match(queue.find(q=>q.id==='uncertain')!.items[0].detail!,/核对是否发出/);
    assert.match(render(w,{lead:response.lead.id,filter:'needs_human'}),/data-conversation-action="mark-sent"/);
  } finally {w.ctx.db.close();}
});
