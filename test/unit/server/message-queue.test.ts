import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createTestContext } from '../../helpers/context.ts';
import { loadDealerFixture, seedLead, seedAssignment, seedOutreach, seedInboundReply } from '../../helpers/fixtures.ts';
import { messageQueue, messageQueueBucket } from '../../../src/server/message-queue.ts';
import { workQueue } from '../../../src/server/work-queue.ts';
import { DM_SEND_IN_PROGRESS_MARK, DM_SEND_UNKNOWN_MARK } from '../../../src/providers/xhs/dm-send.ts';

it('classifies outreach, with terminal cancellation before stale unknown evidence', () => {
  for (const [status, expected] of [['DRAFT','review'],['READY_FOR_REVIEW','review'],['APPROVED','ready'],['SENT','sent'],['SENT_MANUALLY','sent'],['FAILED','failed'],['BLOCKED','needs_human'],['CANCELLED',null]] as const) {
    assert.equal(messageQueueBucket(status,false),expected);
  }
  for (const status of ['READY_FOR_REVIEW','APPROVED','FAILED','BLOCKED'] as const) assert.equal(messageQueueBucket(status,true),'needs_human');
  assert.equal(messageQueueBucket('CANCELLED',true),null);
});

it('counts every message using reply audit evidence, independent of item projection', () => {
  const ctx=createTestContext();
  try {
    loadDealerFixture(ctx);
    const a=ctx.db.table('xhs_accounts').findMany()[0];
    const lead=seedLead(ctx,{dealer_id:a.dealer_id,platform_user_id:'queue-matrix'});
    const assignment=seedAssignment(ctx,{lead_id:lead.id,account_id:a.id});
    for (const [index,reason] of [DM_SEND_UNKNOWN_MARK,DM_SEND_IN_PROGRESS_MARK].entries()) {
      const row=seedOutreach(ctx,{lead_id:lead.id,account_id:a.id,assignment_id:assignment.id,kind:index?'follow_up':'first_touch',status:'APPROVED'});
      ctx.db.table('outreach').update(row.id,{blocked_reason:reason});
    }
    const {conversation,message}=seedInboundReply(ctx,{lead_id:lead.id,account_id:a.id});
    for (const [id,action,details,bucket] of [
      ['fresh',null,{},'review'],
      ['manual','reply.approved',{manual_send_required:true},'ready'],
      ['retry','reply.send_failed',{retryable:true,status:'UNAVAILABLE'},'failed'],
      ['unknown','reply.send_failed',{retryable:true,status:'REQUIRES_REVIEW'},'needs_human'],
    ] as const) {
      ctx.db.table('conversation_messages').insert({...message,id,direction:'outbound',status:'draft'});
      if(action) ctx.audit.event({actor:'operator:test',action,entity_type:'conversation_message',entity_id:id,details});
      assert.equal(messageQueue(ctx,a.dealer_id).find(m=>m.id===id)?.bucket,bucket);
    }
    const rows=messageQueue(ctx,a.dealer_id);
    assert.equal(rows.length,6);
    assert.equal(rows.filter(m=>m.bucket==='needs_human').length,3);
    const withItems=workQueue(ctx,a.dealer_id);
    assert.deepEqual(workQueue(ctx,a.dealer_id,false).map(c=>[c.id,c.count]),withItems.map(c=>[c.id,c.count]));
    assert.equal(withItems.find(c=>c.id==='send')?.count,1);
    assert.equal(withItems.find(c=>c.id==='uncertain')?.count,3);
    ctx.db.table('conversations').update(conversation.id,{status:'closed'});
    assert.equal(messageQueue(ctx,a.dealer_id).filter(m=>m.kind==='reply').length,0);
    ctx.db.table('leads').update(lead.id,{suppressed:true});
    assert.equal(messageQueue(ctx,a.dealer_id).length,0);
  } finally {ctx.db.close();}
});
