import assert from 'node:assert/strict';
import {it} from 'node:test';
import {createTestContext} from '../../helpers/context.ts';
import {loadDealerFixture, seedLead} from '../../helpers/fixtures.ts';
import {consoleMetrics,currentBuyerCount} from '../../../src/server/console-metrics.ts';
import {workQueueCount} from '../../../src/server/work-queue.ts';
it('separates current buyer stock, removed buyers and human work items with explicit scopes',()=>{
 const ctx=createTestContext();try{
  loadDealerFixture(ctx);const dealer=ctx.db.table('dealers').findMany()[0]!;
  const buyer=seedLead(ctx,{dealer_id:dealer.id,platform_user_id:'buyer',stage:'QUALIFIED'});
  seedLead(ctx,{dealer_id:dealer.id,platform_user_id:'done',stage:'WON'});
  seedLead(ctx,{dealer_id:dealer.id,platform_user_id:'lost',stage:'LOST'});
  const sales=seedLead(ctx,{dealer_id:dealer.id,platform_user_id:'sales',stage:'QUALIFIED'});ctx.db.table('leads').update(sales.id,{actor_type:'DEALER_OR_SALES'});
  seedLead(ctx,{dealer_id:dealer.id,platform_user_id:'dnd',stage:'QUALIFIED',suppressed:true});
  assert.equal(currentBuyerCount(ctx,dealer.id),1);
  const metrics=consoleMetrics(ctx,dealer.id);assert.equal(metrics.pending_items,workQueueCount(ctx,dealer.id));assert.match(metrics.buyers_scope,/当前/);assert.match(metrics.pending_scope,/待办项/);
  assert.equal(ctx.db.table('leads').get(buyer.id)?.stage,'QUALIFIED');
 }finally{ctx.db.close();}
});
