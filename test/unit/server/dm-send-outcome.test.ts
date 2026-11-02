/**
 * A send whose outcome could not be established is never offered a second automatic send: the message may already be
 * with the customer. The card says what to do instead — check Xiaohongshu, then register it or cancel it.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DM_SEND_IN_PROGRESS_MARK, DM_SEND_UNKNOWN_MARK } from '../../../src/providers/xhs/dm-send.ts';
import { conversationsPage } from '../../../src/server/pages/conversations.ts';
import { leadDetailPage } from '../../../src/server/pages/leads.ts';
import type { PageEnv } from '../../../src/server/pages/shell.ts';
import type { RequestContext } from '../../../src/server/http.ts';
import { assignLead } from '../../../src/skills/acquisition/account-assignment/index.ts';
import { createTestContext, type TestContext } from '../../helpers/context.ts';
import { dealerIdByKey, loadDealerFixture, seedLead, seedOutreach } from '../../helpers/fixtures.ts';

function render(ctx: TestContext, dealerId: string, leadId: string): string {
  const env = { runtime: { ctx, config: { warnings: [] } }, options: { auth_enabled: true } } as unknown as PageEnv;
  const rc = { query: new URLSearchParams({ dealer: dealerId }), params: { id: leadId }, req: { headers: {} }, operator: 'op' } as unknown as RequestContext;
  return String(leadDetailPage(env, rc).html);
}

/** an approved outreach on an account whose session can send, with the given blocked_reason from the last attempt */
function seedApproved(ctx: TestContext, dealerId: string, blockedReason: string | null): string {
  const lead = seedLead(ctx, { dealer_id: dealerId, platform_user_id: 'u-dm-outcome', stage: 'QUALIFIED' });
  const assignment = assignLead(ctx, lead.id, { actor: 'test' }).assignment;
  assert.ok(assignment, 'the fleet controller picked an account');
  const outreach = seedOutreach(ctx, { lead_id: lead.id, account_id: assignment.account_id, assignment_id: assignment.id, status: 'APPROVED' });
  ctx.db.table('outreach').update(outreach.id, { blocked_reason: blockedReason });
  ctx.db.table('capability_snapshots').insert({
    id: `cap_${outreach.id}`,
    provider: ctx.xhs.name,
    account_id: assignment.account_id,
    capability: 'send_messages',
    status: 'AVAILABLE',
    reason: '由该账号自己的登录会话发送',
    checked_at: ctx.clock.iso(),
  });
  return lead.id;
}

describe('a DM whose outcome is unknown', () => {
  it('drops 通过平台发送 and tells the operator to confirm in Xiaohongshu first', () => {
    const ctx = createTestContext();
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const leadId = seedApproved(ctx, dealerId, `REQUIRES_REVIEW: 私信${DM_SEND_UNKNOWN_MARK}，请在小红书中确认后再登记，不要重试：提交后未能读回`);

    const html = render(ctx, dealerId, leadId);
    assert.doesNotMatch(html, /通过平台发送/, 'no second automatic send for a message that may already be delivered');
    assert.match(html, /我已在小红书发送/, 'registering it by hand is still offered');
    assert.match(html, /取消/);
    assert.match(html, /这条私信不会自动重发/);
  });

  it('does not offer conflicting actions or manual-send instructions during submission', () => {
    const ctx = createTestContext();
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const leadId = seedApproved(ctx, dealerId, DM_SEND_IN_PROGRESS_MARK);
    const html = render(ctx, dealerId, leadId);
    assert.doesNotMatch(html, /data-url="[^"]+\/(?:send|mark-sent|cancel|approve)"/);
    assert.match(html, /请等待结果/);
  });

  it('distinguishes login required, unavailable, review, stale and unchecked capability', () => {
    for (const status of ['REQUIRES_AUTH', 'UNAVAILABLE', 'REQUIRES_REVIEW'] as const) {
      const ctx = createTestContext();
      const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
      const leadId = seedApproved(ctx, dealerId, null);
      const cap = ctx.db.table('capability_snapshots').findOne({ capability: 'send_messages' })!;
      ctx.db.table('capability_snapshots').update(cap.id, { status });
      const html = render(ctx, dealerId, leadId);
      assert.match(html, status === 'REQUIRES_AUTH' ? /需要重新扫码登录/ : status === 'REQUIRES_REVIEW' ? /需要人工确认/ : /当前无法通过系统发送/);
      assert.doesNotMatch(html, /当前发送能力尚未确认/);
      ctx.clock.advance({ minutes: 16 });
      assert.match(render(ctx, dealerId, leadId), /上次发送检测已过期/);
      ctx.db.run('DELETE FROM capability_snapshots');
      assert.match(render(ctx, dealerId, leadId), /当前发送能力尚未检测/);
    }
  });

  it('suppresses duplicate-send advice across lead and conversation details regardless of capability', () => {
    for (const reason of [DM_SEND_IN_PROGRESS_MARK, `${DM_SEND_UNKNOWN_MARK}：提交后未确认`]) {
      for (const capability of ['unavailable', 'stale', 'missing'] as const) {
        const ctx = createTestContext();
        const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
        const leadId = seedApproved(ctx, dealerId, reason);
        const cap = ctx.db.table('capability_snapshots').findOne({ capability: 'send_messages' })!;
        if (capability === 'missing') ctx.db.run('DELETE FROM capability_snapshots');
        else if (capability === 'unavailable') ctx.db.table('capability_snapshots').update(cap.id, { status: 'UNAVAILABLE' });
        else ctx.clock.advance({ minutes: 16 });
        const leadHtml = render(ctx, dealerId, leadId);
        assert.doesNotMatch(leadHtml, /可由负责账号在|里自己发|发完，回到这里|复制私信|打开客服工作台|你已通过，等人去发/);
        const next = leadHtml.match(/<b>下一步：<\/b>([^<]+)/)?.[1] ?? '';
        assert.match(next, reason === DM_SEND_IN_PROGRESS_MARK ? /正在提交，请等待结果/ : /先到小红书核实.*勿重发/);
        const env = { runtime: { ctx, config: { warnings: [] } }, options: { auth_enabled: true } } as unknown as PageEnv;
        const rc = { query: new URLSearchParams({ dealer: dealerId, lead: leadId, filter: 'all' }), params: {}, req: { headers: {} }, operator: 'op' } as unknown as RequestContext;
        const html = String(conversationsPage(env, rc).html);
        const editor = html.match(/<section class="cv-outreach"[\s\S]*?<\/section>/)?.[0];
        assert.ok(editor, 'the requested pending outreach opens in conversation detail');
        assert.doesNotMatch(editor, /已通过，待发送|复制私信|去小红书粘贴|data-outreach-action="(?:approve|send|copy)"/);
        if (reason === DM_SEND_IN_PROGRESS_MARK) {
          assert.match(editor, /正在提交，等待结果/);
          assert.doesNotMatch(editor, /data-outreach-action=/);
        } else {
          assert.match(editor, /发送结果待核实，勿重发/);
          assert.match(editor, /data-outreach-action="mark-sent"/);
          assert.match(editor, /核实未发出，取消/);
        }
        ctx.db.close();
      }
    }
  });

  it('keeps the send button when the platform send is simply available', () => {
    const ctx = createTestContext();
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const leadId = seedApproved(ctx, dealerId, null);

    const html = render(ctx, dealerId, leadId);
    assert.match(html, /确认发送/);
    assert.match(html, /data-confirm="确认将这条已审核私信发送给客户/);
    assert.match(html, /用这个账号自己的登录状态发/, 'the capability note says where the message comes from');
    assert.doesNotMatch(html, /这条私信不会自动重发/);
  });
});
