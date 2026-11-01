import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext } from '../../helpers/context.ts';
import { loadDealerFixture, dealerIdByKey, seedLead, seedAssignment, seedOutreach } from '../../helpers/fixtures.ts';
import { workQueue } from '../../../src/server/work-queue.ts';
import { withInline } from '../../../src/server/work-queue-inline.ts';

it('待我处理 items carry the draft, who sends it and whether it can be sent from here', () => {
  const ctx = createTestContext();
  try {
    const dealer = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const account = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealer })[0]!;
    const lead = seedLead(ctx, { dealer_id: dealer, platform_user_id: 'inline-review', stage: 'OUTREACH_READY' });
    const asg = seedAssignment(ctx, { lead_id: lead.id, account_id: account.id });
    const review = seedOutreach(ctx, { lead_id: lead.id, account_id: account.id, assignment_id: asg.id, status: 'READY_FOR_REVIEW' });
    const other = seedLead(ctx, { dealer_id: dealer, platform_user_id: 'inline-send', stage: 'OUTREACH_READY' });
    const asg2 = seedAssignment(ctx, { lead_id: other.id, account_id: account.id });
    const approved = seedOutreach(ctx, { lead_id: other.id, account_id: account.id, assignment_id: asg2.id, status: 'APPROVED' });

    const queue = withInline(ctx, workQueue(ctx, dealer));
    const item = (cat: string, id: string) => queue.find((c) => c.id === cat)!.items.find((i) => i.id === id)!.inline;
    const r = item('outreach', review.id);
    assert.ok(r && r.kind === 'outreach');
    assert.equal(r.status, 'READY_FOR_REVIEW');
    assert.equal(r.message, review.message);
    assert.equal(r.account_name, account.nickname);
    assert.equal(r.can_send, false, 'a draft under review is never sendable from the list');
    const s = item('send', approved.id);
    assert.ok(s && s.kind === 'outreach');
    assert.equal(s.can_send, false, 'no recent confirmed send capability, so only copy and 我已发送 are offered');
    assert.doesNotMatch(JSON.stringify(queue), /factual_verification|REQUIRES_AUTH|xiaohongshu-mcp/);
  } finally { ctx.db.close(); }
});
