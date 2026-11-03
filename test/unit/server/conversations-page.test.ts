/**
 * 对话 page: a Xiaohongshu-shaped inbox. People on the left (needs-human first, including the ones who were messaged
 * and never wrote back), the thread on the right with our sent DM and their reply, and a composer that takes the
 * CUSTOMER's words — the one step the platform leaves to a human, said plainly and bound to the right person.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { leadDetailPage } from '../../../src/server/pages/leads.ts';
import { conversationsPage, conversationDetailPage } from '../../../src/server/pages/conversations.ts';
import { userIdFromProfileLink } from '../../../src/server/api/sales.ts';
import type { PageEnv } from '../../../src/server/pages/shell.ts';
import type { RequestContext } from '../../../src/server/http.ts';
import { recordInboxPollFailure } from '../../../src/skills/sales/conversation/inbox-health.ts';
import { assignLead } from '../../../src/skills/acquisition/account-assignment/index.ts';
import { createTestContext, type TestContext } from '../../helpers/context.ts';
import { dealerIdByKey, loadDealerFixture, seedLead, seedOutreach, seedAppointment, seedAssignment } from '../../helpers/fixtures.ts';

function render(ctx: TestContext, dealerId: string, query: Record<string, string> = {}, dmReader = false): string {
  const xhs = dmReader ? { kind: 'mcp', mcp: { dm_reader: { helper_path: '/fixture/reader', data_dir: '/fixture' } } } : undefined;
  const env = { runtime: { ctx, config: { warnings: [], xhs } }, options: { auth_enabled: true } } as unknown as PageEnv;
  const rc = { query: new URLSearchParams({ dealer: dealerId, ...query }), params: {}, req: { headers: {} }, operator: 'op' } as unknown as RequestContext;
  return String(conversationsPage(env, rc).html);
}

function renderThread(ctx: TestContext, conversationId: string): string {
  const env = { runtime: { ctx, config: { warnings: [] } }, options: { auth_enabled: true } } as unknown as PageEnv;
  const rc = { query: new URLSearchParams(), params: { id: conversationId }, req: { headers: {} }, operator: 'op' } as unknown as RequestContext;
  return String(conversationDetailPage(env, rc).html);
}

/** a lead this store messaged; `replied` also stores the customer's answer, which makes it a conversation */
function seedContacted(ctx: TestContext, dealerId: string, user: string, replied?: string): { leadId: string; accountId: string; conversationId: string } {
  const lead = seedLead(ctx, { dealer_id: dealerId, platform_user_id: user, stage: 'CONTACTED' });
  const assignment = assignLead(ctx, lead.id, { actor: 'test' }).assignment;
  assert.ok(assignment, 'the fleet controller picked an account');
  seedOutreach(ctx, { lead_id: lead.id, account_id: assignment.account_id, assignment_id: assignment.id, status: 'SENT_MANUALLY' });
  const conversationId = `conv_${user}`;
  if (replied !== undefined) {
    const now = ctx.clock.iso();
    ctx.db.table('conversations').insert({
      id: conversationId,
      lead_id: lead.id,
      account_id: assignment.account_id,
      status: 'open',
      slots: {},
      ai_turns: 1,
      needs_human: true,
      handoff_reason: '客户在还价，需要销售接手',
      last_message_at: now,
      created_at: now,
      updated_at: now,
    });
    ctx.db.table('conversation_messages').insert({
      id: `msg_${user}`,
      conversation_id: conversationId,
      direction: 'inbound',
      content: replied,
      intents: [],
      extracted: {},
      status: 'received',
      fact_refs: [],
      provider_message_id: null,
      engine: 'rules',
      created_at: now,
    });
  }
  return { leadId: lead.id, accountId: assignment.account_id, conversationId };
}

function seedDraft(ctx: TestContext, conversationId: string, id: string, content: string): void {
  ctx.db.table('conversation_messages').insert({
    id,
    conversation_id: conversationId,
    direction: 'outbound',
    content,
    intents: [],
    extracted: {},
    status: 'draft',
    fact_refs: [],
    provider_message_id: null,
    engine: 'rules',
    created_at: ctx.clock.iso(),
  });
}

function historyAndWorkbench(html: string): { history: string; workbench: string } {
  const historyStart = html.indexOf('class="im-thread"');
  const workbenchStart = html.indexOf('class="cv-workbench"');
  assert.ok(historyStart >= 0 && workbenchStart > historyStart, 'the thread has distinct history and reply work areas');
  return { history: html.slice(historyStart, workbenchStart), workbench: html.slice(workbenchStart) };
}

describe('对话 inbox', () => {
  it('lists people like a message app: a thread, someone still waiting, and the ones needing a person first', () => {
    const ctx = createTestContext();
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    seedContacted(ctx, dealerId, 'u-waiting');
    const { conversationId } = seedContacted(ctx, dealerId, 'u-replied', '能不能再便宜点');

    const html = render(ctx, dealerId);
    assert.match(html, /class="im"/);
    assert.match(html, /class="im-list"/);
    assert.match(html, /im-list-title">会话/);
    assert.match(html, /u-replied/);
    assert.match(html, /u-waiting/, 'someone who never wrote back is still in the inbox');
    assert.match(html, /你已发出私信，等待回复/, 'and their row says why it is empty');
    assert.ok(html.indexOf('u-replied') < html.indexOf('u-waiting'), 'the one needing a person is first');
    assert.match(html, /需要人工/);
    assert.match(html, new RegExp(`/conversations/${conversationId}`), 'the row opens the thread');
  });

  it('with nothing yet, the right pane explains the page instead of showing an empty table', () => {
    const ctx = createTestContext();
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');

    const html = render(ctx, dealerId);
    // An empty pane states what is true and offers the one next step; how the flow works is behind the page's 「?」.
    assert.match(html, /还没有发出过私信/);
    assert.match(html, /查看客户线索/);
    assert.match(html, /客户回的话要你贴进来/, 'the step the platform forces on a human is still disclosed');
    assert.doesNotMatch(html, /class="flow"/, 'no numbered four-card diagram fills the empty pane');
  });

  it('a thread shows what we sent, what they said, and a draft that never pretends to be delivered', () => {
    const ctx = createTestContext();
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const { conversationId, accountId } = seedContacted(ctx, dealerId, 'u-thread', '这周六能去看车吗');
    ctx.db.table('conversation_messages').insert({
      id: 'msg_draft',
      conversation_id: conversationId,
      direction: 'outbound',
      content: '周六 09:00-18:00 都在，您方便几点？',
      intents: [],
      extracted: {},
      status: 'draft',
      fact_refs: [],
      provider_message_id: null,
      engine: 'llm',
      created_at: ctx.clock.iso(),
    });

    const html = renderThread(ctx, conversationId);
    assert.match(html, /class="im-msg is-out"[\s\S]*您好，看到您在关注宝马i3/, 'our sent DM is in the thread, on our side');
    assert.match(html, /class="im-msg is-in"[\s\S]*这周六能去看车吗/, 'their reply is on theirs');
    assert.match(html, /Rovi 起草 · 未发送/);
    assert.match(html, /\/api\/messages\/msg_draft\/approve/);
    assert.match(html, /\/api\/messages\/msg_draft\/mark-sent/);
    assert.match(html, /客户在还价，需要销售接手/, 'the handoff reason is on the thread, not buried');
    assert.match(html, /客户需求/);

    // the composer takes the customer's words, bound to that customer and that account
    assert.match(html, /客户消息原文/);
    assert.match(html, /<input type="hidden" name="platform_user_id" value="u-thread">/);
    assert.match(html, new RegExp(`<input type="hidden" name="account_id" value="${accountId}">`));
    assert.match(html, /data-api="\/api\/conversations\/inbound"/);

    const { history, workbench } = historyAndWorkbench(html);
    assert.match(history, /这周六能去看车吗/, 'received words remain in the history');
    assert.doesNotMatch(history, /周六 09:00-18:00 都在，您方便几点？|data-reply-draft|\/api\/messages\/msg_draft\//, 'an unsent reply is never a sent-message bubble');
    assert.match(workbench, /周六 09:00-18:00 都在，您方便几点？/);
    assert.match(workbench, /待处理回复/);
  });

  it('preserves every pending draft outside the history and opens the newest for review', () => {
    const ctx = createTestContext();
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const { conversationId } = seedContacted(ctx, dealerId, 'u-multiple-drafts', '有什么现车');
    seedDraft(ctx, conversationId, 'msg_pending_older', '这是较早准备的现车回复。');
    ctx.clock.advance({ minutes: 1 });
    seedDraft(ctx, conversationId, 'msg_pending_newer', '这是后来准备的到店回复。');

    const { history, workbench } = historyAndWorkbench(renderThread(ctx, conversationId));
    assert.doesNotMatch(history, /这是较早准备的现车回复|这是后来准备的到店回复|data-reply-draft/);
    assert.match(workbench, /2 份草稿/);
    assert.match(workbench, /这是较早准备的现车回复/);
    assert.match(workbench, /这是后来准备的到店回复/);
    assert.match(workbench, /\/api\/messages\/msg_pending_older\/approve/);
    assert.match(workbench, /\/api\/messages\/msg_pending_newer\/approve/);
    assert.match(workbench, /<details[^>]*\bopen\b[^>]*data-reply-draft="msg_pending_newer"/);
    assert.doesNotMatch(workbench, /<details[^>]*\bopen\b[^>]*data-reply-draft="msg_pending_older"/);
  });

  it('offers manual confirmation without another send when the provider outcome is unknown', () => {
    const ctx = createTestContext();
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const { conversationId } = seedContacted(ctx, dealerId, 'u-unknown-send', '周末能到店吗');
    seedDraft(ctx, conversationId, 'msg_unknown_send', '欢迎到店看看。');
    ctx.audit.event({
      actor: 'operator:test', action: 'reply.send_failed', entity_type: 'conversation_message', entity_id: 'msg_unknown_send',
      details: { status: 'REQUIRES_REVIEW', retryable: false, reason: '发送结果未知，msg_secret123 XHS_DM_SENDER http://127.0.0.1:18060/mcp' },
    });

    const html = renderThread(ctx, conversationId);
    assert.match(html, /发送结果待确认/);
    assert.match(html, /先在小红书核对/);
    assert.match(html, /\/api\/messages\/msg_unknown_send\/mark-sent/);
    assert.doesNotMatch(html, /\/api\/messages\/msg_unknown_send\/approve|重试发送/);
    assert.match(html, /<textarea[^>]*id="reply-text-msg_unknown_send"[^>]*readonly/);
    assert.doesNotMatch(html, /msg_secret123|XHS_DM_SENDER|127\.0\.0\.1:18060/);
  });

  it('requires review before a separate send after a confirmed retryable failure', () => {
    const ctx = createTestContext();
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const { conversationId } = seedContacted(ctx, dealerId, 'u-retry-send', '现在可以来吗');
    seedDraft(ctx, conversationId, 'msg_retry_send', '欢迎到店看看。');
    ctx.audit.event({
      actor: 'operator:test', action: 'reply.send_failed', entity_type: 'conversation_message', entity_id: 'msg_retry_send',
      details: { status: 'UNAVAILABLE', retryable: true, reason: 'timeout' },
    });

    const html = renderThread(ctx, conversationId);
    assert.match(html, /发送失败/);
    assert.match(html, /data-conversation-action="approve" data-url="\/api\/messages\/msg_retry_send\/approve">审核通过/);
    assert.match(html, /\/api\/messages\/msg_retry_send\/mark-sent/);
    assert.doesNotMatch(html, /稍后会自动重试/);
  });

  it('keeps the needs-human filter (and the old link), and a stranger can still be registered by hand', () => {
    const ctx = createTestContext();
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    seedContacted(ctx, dealerId, 'u-quiet');
    seedContacted(ctx, dealerId, 'u-loud', '能不能再便宜点');

    const filtered = render(ctx, dealerId, { filter: 'needs_human' });
    assert.match(filtered, /u-loud/);
    assert.doesNotMatch(filtered, /u-quiet/);
    assert.match(render(ctx, dealerId, { needs_human: '1' }), /u-loud/, 'the old link still works');

    const fresh = render(ctx, dealerId, { new: '1' });
    assert.match(fresh, /新客户主动私信/);
    assert.match(fresh, /客户主页链接/);
    assert.match(fresh, /粘贴他的小红书主页链接/, '并且说清楚这个链接从哪来');
  });

  it('a do-not-contact customer gets no composer at all', () => {
    const ctx = createTestContext();
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const { leadId, conversationId } = seedContacted(ctx, dealerId, 'u-dnc', '别再发了');
    seedDraft(ctx, conversationId, 'msg_dnc_pending', '这份旧草稿不应再发送。');
    ctx.db.table('leads').update(leadId, { suppressed: true, suppression_reason: '客户要求勿扰' });

    const html = renderThread(ctx, conversationId);
    assert.match(html, /已加入勿扰名单/);
    assert.doesNotMatch(html, /客户消息原文/);
    assert.doesNotMatch(html, /data-reply-draft|\/api\/messages\/msg_dnc_pending\//, 'even a remaining draft has no send or record-sent controls');
    assert.doesNotMatch(historyAndWorkbench(html).history, /这份旧草稿不应再发送/);
  });

  it('archives discarded unsent replies separately from delivered history', () => {
    const ctx = createTestContext();
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const { leadId, conversationId } = seedContacted(ctx, dealerId, 'u-discarded', '不用再联系');
    seedDraft(ctx, conversationId, 'msg_discarded', '这份内容从未发给客户。');
    ctx.db.table('conversation_messages').update('msg_discarded', { status: 'discarded' });
    ctx.db.table('leads').update(leadId, { suppressed: true });
    const html = renderThread(ctx, conversationId);
    const { history, workbench } = historyAndWorkbench(html);
    assert.doesNotMatch(history, /这份内容从未发给客户/);
    assert.match(workbench, /已停止使用的草稿/);
    assert.match(workbench, /以下文字未发送/);
    assert.match(workbench, /这份内容从未发给客户/);
    assert.doesNotMatch(html, /\/api\/messages\/msg_discarded\//);
  });

  it('points a new customer intake to account setup when no active accounts remain', () => {
    const ctx = createTestContext();
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    for (const account of ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId })) {
      ctx.db.table('xhs_accounts').update(account.id, { removed_at: ctx.clock.iso() });
    }

    const html = render(ctx, dealerId, { new: '1' });
    assert.match(html, /先添加一个负责账号/);
    assert.match(html, new RegExp(`href="/accounts\\?dealer=${dealerId}#add-account">添加账号`));
    assert.doesNotMatch(html, /data-api="\/api\/conversations\/inbound"|<select name="account_id"/, 'an unusable intake form is not offered');
  });
});

describe('粘贴主页链接登记新客户', () => {
  it('takes the id out of a copied profile link, and leaves a typed id alone', () => {
    assert.equal(userIdFromProfileLink('https://www.xiaohongshu.com/user/profile/5f3a1b2c000000000101d4e2?xsec_token=AB1'), '5f3a1b2c000000000101d4e2');
    assert.equal(userIdFromProfileLink('  https://www.xiaohongshu.com/user/profile/5f3a1b2c000000000101d4e2/  '), '5f3a1b2c000000000101d4e2');
    assert.equal(userIdFromProfileLink('5f3a1b2c000000000101d4e2'), '5f3a1b2c000000000101d4e2');
    // Not a link we understand: kept as typed so the person sees their own input in the error, not a mangled one.
    assert.equal(userIdFromProfileLink('https://example.com/a/b/我'), 'https://example.com/a/b/我');
  });
});

describe('inbound action consequences', () => {
  it('uses the effective account policy instead of promising save-only behavior', () => {
    const ctx = createTestContext();
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const { leadId, accountId } = seedContacted(ctx, dealerId, 'policy-copy');
    ctx.db.table('xhs_accounts').update(accountId, { outreach_approval_policy: 'AUTO' });
    let html = render(ctx, dealerId, { lead: leadId });
    assert.match(html, /只生成待审回复，不会自动发送/);
    assert.match(html, /登记客户消息/);
    assert.doesNotMatch(html, />保存客户的话<|私信不会自动发出去/);
    ctx.db.table('xhs_accounts').update(accountId, { outreach_approval_policy: 'REVIEW_REQUIRED' });
    html = render(ctx, dealerId, { lead: leadId });
    assert.match(html, /只生成待审回复，不会自动发送/);
    assert.doesNotMatch(html, /此账号允许自动回复/);
    const newPerson = render(ctx, dealerId, { new: '1' });
    assert.match(newPerson, /data-inbound-consequence=/);
  });
});


it('missing conversation shows recovery and never exposes another dealer customer', () => {
  const ctx = createTestContext();
  const dealers = loadDealerFixture(ctx);
  const dealer = dealerIdByKey(dealers, 'hz-bmw');
  const lead = seedLead(ctx, { dealer_id: dealer, platform_user_id: 'not-started' });
  const html = render(ctx, dealer, { lead: lead.id });
  assert.match(html, /暂时无法打开这条对话/);
  assert.ok(html.includes(`/leads/${lead.id}`));
  const other = ctx.db.table('dealers').findMany({}).find(d => d.id !== dealer)!;
  assert.doesNotMatch(render(ctx, other.id, { lead: lead.id }), new RegExp(`/leads/${lead.id}`));
});

it('lead detail delegates draft handling to guarded conversation workbench', () => {
  const ctx = createTestContext();
  const dealer = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
  const person = seedContacted(ctx, dealer, 'handoff-detail', '想了解置换');
  seedDraft(ctx, person.conversationId, 'draft-detail', '请问您现在的车型？');
  const env = { runtime: { ctx, config: { warnings: [] } }, options: { auth_enabled: true } } as unknown as PageEnv;
  const rc = { query: new URLSearchParams({ dealer }), params: { id: person.leadId }, req: { headers: {} }, operator: 'test' } as unknown as RequestContext;
  const html = String(leadDetailPage(env, rc).html);
  assert.match(html, /查看并处理回复/);
  assert.match(html, /客户在还价，需要销售接手/);
  assert.doesNotMatch(html, /data-url="\/api\/messages\/draft-detail\/approve"/);
  ctx.db.table('leads').update(person.leadId, { suppressed: true });
  assert.match(render(ctx, dealer, { lead: person.leadId }), /勿扰 · 已停止联系/);
  assert.doesNotMatch(String(leadDetailPage(env, rc).html), /data-api="\/api\/leads\/[^"]+\/inbound"/);
});

describe('对话 · 待审核', () => {
  it('opens on the DMs waiting for review, the first one open, with the next one ready', () => {
    const ctx = createTestContext();
    try {
      const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
      const draft = (user: string) => {
        const lead = seedLead(ctx, { dealer_id: dealerId, platform_user_id: user, stage: 'OUTREACH_READY' });
        const a = assignLead(ctx, lead.id, { actor: 'test' }).assignment!;
        return seedOutreach(ctx, { lead_id: lead.id, account_id: a.account_id, assignment_id: a.id, status: 'READY_FOR_REVIEW' });
      };
      const first = draft('u-review-first');
      ctx.clock.advance({ minutes: 5 });
      draft('u-review-second');
      const html = render(ctx, dealerId);
      assert.match(html, /aria-current="page" href="[^"]*filter=review[^"]*">待审核 <span>2<\/span>/, 'lands on 待审核');
      assert.match(html, new RegExp(`data-outreach="${first.id}"`), 'the oldest waiting DM is open');
      assert.match(html, /第 1\/2 个待审核会话/);
      assert.match(html, /data-conversation-header-count>2<\/span>/);
      assert.match(html, /data-next="[^"]*lead=[^"]*filter=review/, 'finishing it opens the next person');
      assert.match(html, /通过并复制/);
      assert.match(html, /不发了/);
      const all = render(ctx, dealerId, { filter: 'all' });
      assert.doesNotMatch(all, /data-outreach=/, 'nothing opens by itself outside 待审核');
      // On a phone the list is hidden while a person is open: 返回会话 must land on the list, not reopen the same person.
      assert.match(html, /class="im-back" href="[^"]*filter=review[^"]*list=1"/);
      const list = render(ctx, dealerId, { filter: 'review', list: '1' });
      assert.doesNotMatch(list, /data-outreach=/, 'the list view opens nobody');
      assert.match(list, /u-review-second|待审核 <span>2<\/span>/);
    } finally { ctx.db.close(); }
  });
});


it('a cancelled outreach cannot leave the lead header promising a sendable draft', () => {
  const ctx = createTestContext();
  try {
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const lead = seedLead(ctx, { dealer_id: dealerId, platform_user_id: 'u-cancelled-review', stage: 'OUTREACH_READY' });
    const assignment = assignLead(ctx, lead.id, { actor: 'test' }).assignment!;
    seedOutreach(ctx, { lead_id: lead.id, account_id: assignment.account_id, assignment_id: assignment.id, status: 'CANCELLED' });
    const env = { runtime: { ctx, config: { warnings: [] } }, options: { auth_enabled: true } } as unknown as PageEnv;
    const rc = { query: new URLSearchParams({ dealer: dealerId }), params: { id: lead.id }, req: { headers: {} } } as unknown as RequestContext;
    const html = String(leadDetailPage(env, rc).html);
    assert.match(html, /私信已作废/);
    assert.match(html, /未找到当前有效私信草稿/);
    assert.doesNotMatch(html, /私信待发/);
  } finally { ctx.db.close(); }
});

it('shows unique referenced offer facts with their real expired status', () => {
  const ctx=createTestContext();
  try {
    const dealer=dealerIdByKey(loadDealerFixture(ctx),'hz-bmw');
    const lead=seedLead(ctx,{dealer_id:dealer,platform_user_id:'expired-offer-detail',stage:'OUTREACH_READY'});
    const a=assignLead(ctx,lead.id,{actor:'test'}).assignment!;
    const outreach=seedOutreach(ctx,{lead_id:lead.id,account_id:a.account_id,assignment_id:a.id,status:'READY_FOR_REVIEW'});
    const offer=ctx.db.table('offers').findMany({dealer_id:dealer})[0]!;
    ctx.db.table('offers').update(offer.id,{valid_until:'2000-01-01'});
    ctx.db.table('outreach').update(outreach.id,{fact_refs:[{kind:'offer',id:offer.id,claim:'同一项置换优惠'},{kind:'offer',id:offer.id,claim:'同一项置换优惠'}]});
    const env={runtime:{ctx,config:{warnings:[]}},options:{auth_enabled:true}} as unknown as PageEnv;
    const rc={query:new URLSearchParams({dealer}),params:{id:lead.id},req:{headers:{}},operator:'test'} as unknown as RequestContext;
    const html=String(leadDetailPage(env,rc).html);
    assert.match(html,/引用的门店事实（1）/);
    assert.equal(html.split('同一项置换优惠').length-1,1);
    assert.match(html,/优惠已过期 · 不可据此承诺/);
  } finally {ctx.db.close();}
});

it('keeps manual reply steps in copy, platform paste, sent confirmation order', () => {
  const ctx=createTestContext();
  try {
    const dealer=dealerIdByKey(loadDealerFixture(ctx),'hz-bmw');
    const p=seedContacted(ctx,dealer,'manual-order','预算二十万');
    seedDraft(ctx,p.conversationId,'manual-order-draft','您好，我是王磊');
    const html=render(ctx,dealer,{lead:p.leadId});
    const copy=html.indexOf('>复制文字</button>'),paste=html.indexOf('>去小红书粘贴</a>',copy),sent=html.indexOf('>我已在小红书发送</button>',paste);
    assert.ok(copy>=0&&paste>copy&&sent>paste);
    assert.match(html,/确认已发出原文/);
  } finally {ctx.db.close();}
});

it('keeps one primary action across multiple outreach drafts and appointments', () => {
  const ctx=createTestContext();
  try {
    const dealerId=dealerIdByKey(loadDealerFixture(ctx),'hz-bmw');
    const lead=seedContacted(ctx,dealerId,'primary-review','我想试驾');
    const assignment=ctx.db.table('lead_assignments').findOne({lead_id:lead.leadId,active:true})!;
    for(let i=0;i<2;i++) {
      seedOutreach(ctx,{lead_id:lead.leadId,account_id:lead.accountId,assignment_id:assignment.id,status:'READY_FOR_REVIEW',kind:'follow_up'});
      seedAppointment(ctx,{lead_id:lead.leadId,dealer_id:dealerId,account_id:lead.accountId});
    }
    const env={runtime:{ctx,config:{warnings:[]}},options:{auth_enabled:true}} as unknown as PageEnv;
    const rc={query:new URLSearchParams({dealer:dealerId}),params:{id:lead.leadId},req:{headers:{}},operator:'op'} as unknown as RequestContext;
    const html=String(leadDetailPage(env,rc).html);
    assert.equal((html.match(/class="btn btn-primary(?: |")/g)??[]).length,1);
    assert.match(html,/确认预约/);assert.match(html,/我已在小红书发送/);
  } finally {ctx.db.close();}
});

it('keeps review, approved, failed and unknown messages separate, retaining all older outreach', () => {
  const ctx=createTestContext();
  try {
    const dealer=dealerIdByKey(loadDealerFixture(ctx),'hz-bmw');
    const lead=seedLead(ctx,{dealer_id:dealer,platform_user_id:'queue-buckets'});
    const assignment=assignLead(ctx,lead.id,{actor:'test'}).assignment!;
    const older=seedOutreach(ctx,{lead_id:lead.id,account_id:assignment.account_id,assignment_id:assignment.id,status:'READY_FOR_REVIEW'});
    ctx.clock.advance({minutes:1});
    const newer=seedOutreach(ctx,{lead_id:lead.id,account_id:assignment.account_id,assignment_id:assignment.id,status:'APPROVED',kind:'follow_up'});
    const html=render(ctx,dealer,{filter:'review'});
    assert.match(html,new RegExp(`data-outreach="${older.id}"`));
    assert.match(html,new RegExp(`data-outreach="${newer.id}"`));
    assert.match(html,/待审核 <span>1<\/span>/);
    assert.match(html,/待发送 <span>1<\/span>/);
    ctx.db.table('outreach').update(older.id,{status:'APPROVED'});
    assert.doesNotMatch(render(ctx,dealer,{filter:'review',list:'1'}),/data-conversation-person/);
    ctx.db.table('outreach').update(newer.id,{blocked_reason:'发送结果未知：正在提交，请等待结果'});
    const unknown=render(ctx,dealer,{filter:'needs_human',lead:lead.id});
    assert.match(unknown,/正在提交，等待结果/);
    const section=unknown.match(new RegExp(`<section[^>]*data-outreach="${newer.id}"[\\s\\S]*?<\\/section>`))![0];
    assert.doesNotMatch(section,/data-outreach-action=/);
    ctx.db.table('outreach').update(newer.id,{status:'CANCELLED'});
    assert.doesNotMatch(render(ctx,dealer,{filter:'needs_human',list:'1'}),/data-conversation-person/);
  } finally {ctx.db.close();}
});

it('retains account/task scope through tabs, back and next; stale scopes never widen', () => {
  const ctx=createTestContext();
  try {
    const dealer=dealerIdByKey(loadDealerFixture(ctx),'hz-bmw');
    const account=ctx.db.table('xhs_accounts').findMany({dealer_id:dealer})[0];
    const run='run_queue_scope';
    ctx.db.table('workflow_runs').insert({id:run,dealer_id:dealer,goal_id:null,workflow:'lead_discovery',trigger:'manual',status:'SUCCEEDED',input:{},output:{},error:null,resumed_from_run_id:null,started_at:ctx.clock.iso(),finished_at:ctx.clock.iso()});
    const ids: string[]=[];
    for(let i=0;i<2;i++) {
      const lead=seedLead(ctx,{dealer_id:dealer,platform_user_id:'scope-'+i});ids.push(lead.id);
      const assignment=seedAssignment(ctx,{lead_id:lead.id,account_id:account.id});
      seedOutreach(ctx,{lead_id:lead.id,account_id:account.id,assignment_id:assignment.id,status:'READY_FOR_REVIEW'});
      ctx.clock.advance({minutes:1});
    }
    ctx.db.table('workflow_steps').insert({id:'step_queue_scope',run_id:run,skill:'lead-discovery',step_key:'discover',seq:0,agent:'test',status:'SUCCEEDED',output:{leads_touched:ids},error:null,started_at:ctx.clock.iso(),finished_at:ctx.clock.iso(),attempts:1});
    const html=render(ctx,dealer,{filter:'review',account_id:account.id,workflow_run_id:run});
    const next=html.match(/data-next="([^"]+)"/)![1];
    assert.match(next,new RegExp('account_id='+account.id));assert.match(next,new RegExp('workflow_run_id='+run));
    assert.match(html,new RegExp('class="im-back" href="[^"]*account_id='+account.id+'[^"]*workflow_run_id='+run));
    assert.doesNotMatch(render(ctx,dealer,{account_id:'missing',filter:'review'}),/data-conversation-person/);
    assert.doesNotMatch(render(ctx,dealer,{workflow_run_id:'missing',filter:'review'}),/data-conversation-person/);
    assert.match(render(ctx,dealer,{filter:'stale'}),/会话筛选无效/);
  } finally {ctx.db.close();}
});

it('queue landing opens only a matching customer and preserves the queue on empty recovery', () => {
  const ctx=createTestContext();
  try {
    const dealer=dealerIdByKey(loadDealerFixture(ctx),'hz-bmw');
    const make=(user:string,status:'BLOCKED'|'APPROVED'|'FAILED')=>{
      const lead=seedLead(ctx,{dealer_id:dealer,platform_user_id:user});
      const a=assignLead(ctx,lead.id,{actor:'test'}).assignment!;
      seedOutreach(ctx,{lead_id:lead.id,account_id:a.account_id,assignment_id:a.id,status});
      return lead.id;
    };
    const blocked=make('landing-blocked','BLOCKED');
    for(const filter of ['ready','failed'] as const) {
      const empty=render(ctx,dealer,{filter});
      const pane=empty.slice(empty.indexOf('class="im-main cv-empty"'));
      assert.match(pane,/当前筛选暂无会话/);
      assert.doesNotMatch(pane,/打开最近会话|处理第一条对话/);
      assert.match(pane,new RegExp('href="[^"]*filter='+filter+'[^"]*new=1'));
      const matching=make('landing-'+filter,filter==='ready'?'APPROVED':'FAILED');
      const html=render(ctx,dealer,{filter});
      const cta=html.match(/class="btn btn-primary" href="([^"]+)">打开最近会话/)![1];
      assert.match(cta,new RegExp('lead='+matching));assert.match(cta,new RegExp('filter='+filter));
      assert.ok(!cta.includes(blocked));
    }
  } finally {ctx.db.close();}
});

it('account-filtered threads keep sent history, inbound account and outreach responsibility separate', () => {
  const ctx=createTestContext();
  try {
    const dealer=dealerIdByKey(loadDealerFixture(ctx),'hz-bmw');
    const person=seedContacted(ctx,dealer,'moved-accounts','客户在乙账号回复');
    const accountA=ctx.db.table('xhs_accounts').require(person.accountId);
    const accountB=ctx.db.table('xhs_accounts').findMany({dealer_id:dealer}).find(a=>a.id!==accountA.id)!;
    ctx.db.table('xhs_accounts').update(accountA.id,{nickname:'甲负责账号'});
    ctx.db.table('xhs_accounts').update(accountB.id,{nickname:'乙负责账号'});
    const first=ctx.db.table('outreach').findOne({lead_id:person.leadId})!;
    ctx.db.table('outreach').update(first.id,{message:'甲账号历史私信'});
    ctx.db.table('conversations').update(person.conversationId,{account_id:accountB.id});
    ctx.db.table('lead_assignments').update(first.assignment_id,{active:false,released_at:ctx.clock.iso(),released_reason:'test transfer'});
    const assignment=seedAssignment(ctx,{lead_id:person.leadId,account_id:accountB.id});
    const sent=seedOutreach(ctx,{lead_id:person.leadId,account_id:accountB.id,assignment_id:assignment.id,status:'SENT_MANUALLY',kind:'follow_up'});
    ctx.db.table('outreach').update(sent.id,{message:'乙账号历史私信'});
    const fromA=render(ctx,dealer,{filter:'sent',account_id:accountA.id,lead:person.leadId});
    assert.match(fromA,/甲账号历史私信/);assert.doesNotMatch(fromA,/乙账号历史私信|客户在乙账号回复/);
    assert.match(fromA,new RegExp('name="account_id" value="'+accountA.id+'"'));
    const intake=render(ctx,dealer,{filter:'sent',account_id:accountA.id,new:'1'});
    const select=intake.match(/<select name="account_id">([\s\S]*?)<\/select>/)![1];
    assert.match(select,new RegExp(accountA.id));assert.ok(!select.includes(accountB.id));
    assert.match(intake,new RegExp('class="im-back" href="[^"]*account_id='+accountA.id+'[^"]*filter=sent'));
    const fromB=render(ctx,dealer,{filter:'sent',account_id:accountB.id,lead:person.leadId});
    assert.match(fromB,/乙账号历史私信/);assert.match(fromB,/客户在乙账号回复/);assert.doesNotMatch(fromB,/甲账号历史私信/);
    assert.match(fromB,new RegExp('name="account_id" value="'+accountB.id+'"'));
    // The conversation remains on B, but an approved outreach on A must name A in its own controls.
    const next=seedOutreach(ctx,{lead_id:person.leadId,account_id:accountA.id,assignment_id:first.assignment_id,status:'APPROVED',kind:'follow_up'});
    const mixed=render(ctx,dealer,{lead:person.leadId,filter:'all'});
    const editor=mixed.match(new RegExp('<section[^>]*data-outreach="'+next.id+'"[\\s\\S]*?</section>'))![0];
    assert.match(editor,/由「甲负责账号」发送/);assert.match(editor,/确认已由「甲负责账号」发出/);assert.doesNotMatch(editor,/乙负责账号/);
    ctx.db.table('outreach').update(next.id,{status:'READY_FOR_REVIEW',message:'待审核的甲账号私信'});
    const review=render(ctx,dealer,{lead:person.leadId,filter:'review'});
    const batch=review.match(/<details class="cv-batch">([\s\S]*?)<\/details>/)![1];
    assert.match(batch,/甲负责账号/);assert.match(batch,/待审核的甲账号私信/);
    assert.doesNotMatch(batch,/乙负责账号/);

  } finally {ctx.db.close();}
});

for (const action of ['reply.send_started', 'reply.send_failed']) it(`hides copy/paste while ${action} needs reconciliation`, () => {
  const ctx = createTestContext();
  const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
  const { conversationId } = seedContacted(ctx, dealerId, 'locked-reply', '到店看看');
  seedDraft(ctx, conversationId, 'msg_locked', '欢迎到店看看。');
  ctx.audit.event({ actor: 'operator:test', action, entity_type: 'conversation_message', entity_id: 'msg_locked', details: { status: 'REQUIRES_REVIEW' } });
  const html = renderThread(ctx, conversationId);
  assert.doesNotMatch(html, /data-reply-copy|data-reply-paste|data-conversation-action="send"/);
  if (action === 'reply.send_started') {
    assert.match(html, /data-reply-submitting="true"/);
    assert.match(html, /data-conversation-action="mark-sent"[^>]*disabled/);
  } else {
    assert.match(html, /data-reply-submitting="false"/);
    assert.match(html, /data-conversation-action="mark-sent"[^>]*>我已在小红书发送/);
  }
});

for (const status of ['UNAVAILABLE', 'REQUIRES_AUTH', 'REQUIRES_REVIEW']) it(`shows non-submitted capability ${status} safely with a recheck action`, () => {
  const ctx = createTestContext();
  const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
  const { conversationId } = seedContacted(ctx, dealerId, 'cap-reply', '到店看看');
  seedDraft(ctx, conversationId, 'msg_cap', '欢迎到店看看。');
  ctx.audit.event({ actor: 'operator:test', action: 'reply.send_unavailable', entity_type: 'conversation_message', entity_id: 'msg_cap', details: { status, reason: 'XHS_DM_SENDER http://127.0.0.1:18060/mcp', submitted: false } });
  const html = renderThread(ctx, conversationId);
  assert.match(html, /未提交/); assert.match(html, /这次没有提交回复/); assert.match(html, /重新检测并尝试发送/);
  assert.doesNotMatch(html, /发送结果待确认|XHS_DM_SENDER|127\.0\.0\.1:18060/);
  assert.match(html, status === 'REQUIRES_AUTH' ? /重新扫码登录/ : status === 'REQUIRES_REVIEW' ? /人工确认/ : /当前无法通过系统发送/);
});

it('provider reply details show customer DM evidence and WeChat follow-up without rewriting stored provenance', async () => {
  const { processInboundMessage } = await import('../../../src/skills/sales/conversation/index.ts');
  const ctx = createTestContext();
  try {
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const account = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId })[0];
    const result = await processInboundMessage(ctx, {
      account_id: account.id, platform_user_id: 'customer-inbox-source', username: '客户',
      content: '我的微信是 test_wx_2026。', received_at: ctx.clock.iso(), provider_message_id: 'real-shaped-inbound-id', source: 'provider',
    });
    const stored = ctx.db.table('leads').require(result.lead.id);
    const signals = ctx.db.table('lead_signals').findMany({ lead_id: stored.id });
    assert.equal(stored.data_mode, 'manual', 'legacy fallback is retained');
    assert.equal(stored.contact.wechat, 'test_wx_2026');
    // A stale persisted recommendation must not override the current contact fields on the read path.
    ctx.db.table('leads').update(stored.id, { next_action: '电话邀约到店' });
    const env = { runtime: { ctx, config: { warnings: [] } }, options: { auth_enabled: true } } as unknown as PageEnv;
    const rc = { query: new URLSearchParams({ dealer: dealerId }), params: { id: stored.id }, req: { headers: {} } } as unknown as RequestContext;
    const html = String(leadDetailPage(env, rc).html);
    const header = html.slice(html.indexOf('<div class="lead-top">'), html.indexOf('<div class="primary lead-client-name">'));
    assert.match(header, /客户私信/);
    assert.doesNotMatch(header, /人工录入/);
    assert.match(html, /微信跟进，邀约到店/);
    assert.doesNotMatch(html, /电话邀约到店/);
    assert.equal(ctx.db.table('leads').require(stored.id).data_mode, 'manual');
    assert.equal(ctx.db.table('leads').require(stored.id).next_action, '电话邀约到店', 'render is read-only');
    assert.deepEqual(ctx.db.table('lead_signals').findMany({ lead_id: stored.id }), signals);

    ctx.db.table('conversation_messages').update(result.message.id, { provider_message_id: null, provider_account_id: null });
    const manualHtml = String(leadDetailPage(env, rc).html);
    const manualHeader = manualHtml.slice(manualHtml.indexOf('<div class="lead-top">'), manualHtml.indexOf('<div class="primary lead-client-name">'));
    assert.match(manualHeader, /人工录入/, 'manual replies must not be presented as verified platform reads');
    assert.doesNotMatch(manualHeader, /客户私信/);
  } finally { ctx.db.close(); }
});

it('describes partial list discovery in the conversations help', () => {
  const ctx = createTestContext();
  try {
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const html = render(ctx, dealerId, {}, true);
    assert.match(html, /从会话列表查找新客户.*陌生人文件夹尚未核查.*该客户的读取记录/);
    assert.doesNotMatch(html, /只检查已知客户|跟客户的私信都在这里/);
  } finally { ctx.db.close(); }
});

it('shows only the selected customer read evidence and omits automatic retry for a login hold', () => {
  const ctx = createTestContext();
  const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
  Object.defineProperty(ctx.xhs, 'mode', { value: 'live' });
  const thread = seedContacted(ctx, dealerId, 'test-peer', '你好');
  recordInboxPollFailure(ctx, thread.accountId, 'REQUIRES_AUTH', 'requires_auth');
  ctx.db.run('INSERT INTO inbox_peer_health(account_id,peer_id,last_success_at) VALUES (?,?,?)', thread.accountId, 'other-peer-private', ctx.clock.iso());
  const html = renderThread(ctx, thread.conversationId);
  const disclosure = html.match(/<details class="cv-context"><summary>私信读取<span>该客户<\/span><\/summary>(.*?)<\/details>/)?.[1] ?? '';
  assert.match(disclosure, /该客户尚无成功读取记录.*需要重新扫码登录/);
  assert.doesNotMatch(disclosure, /other-peer-private|最早可重试|REQUIRES_AUTH/);
  ctx.db.close();
});
