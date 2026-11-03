import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createAppContext } from '../../../src/app/context.ts';
import { silentLogger } from '../../../src/core/logger.ts';
import { loadConfig } from '../../../src/app/config.ts';
import { SimulationXhsProvider } from '../../../src/providers/xhs/simulation.ts';
import type { XhsProvider } from '../../../src/providers/xhs/types.ts';
import { holdInboxUntilCompleteRead, inboxPeerHoldReason } from '../../../src/skills/sales/conversation/inbox-health.ts';
import { automaticMessageEligibility, dispatchAutomaticMessages, initializeAutomaticMessaging } from '../../../src/skills/sales/automatic-messages.ts';
import { pollInbox, processInboundMessage, sendAutomaticReply } from '../../../src/skills/sales/conversation/index.ts';
import { prepareOutreach, sendAutomaticOutreach } from '../../../src/skills/sales/outreach/index.ts';
import { createWorld, seedSignalLead, setDealerSetting, type World } from '../outreach/helpers.ts';
import { seedSuppression } from '../../helpers/fixtures.ts';

const WANG = 'xhs-hz-sales-wang';
function setup(enabled = true, available = true) {
  const w = createWorld({ send_messages: available, receive_messages: true });
  const accountId = w.account(WANG);
  w.ctx.db.table('xhs_accounts').update(accountId, { duties: ['sales'] });
  setDealerSetting(w, { min_outreach_interval_minutes: 0, daily_outreach_limit: 100, max_ai_conversation_turns: 30 });
  w.ctx.automaticMessaging = { enabled, cutover_at: '2026-09-12T01:59:59.000Z' };
  return { ...w, accountId };
}
function wrap(w: World, overrides: Partial<XhsProvider>): void {
  const proxy = Object.create(w.ctx.xhs) as XhsProvider;
  Object.assign(proxy, overrides);
  w.ctx.xhs = proxy;
}
function inbound(w: ReturnType<typeof setup>, user: string, content: string, defer = false, received_at?: string) {
  return processInboundMessage(w.ctx, { account_id: w.accountId, platform_user_id: user, source: 'provider', content, provider_message_id: `${user}-${w.ctx.db.table('conversation_messages').count({})}`, ...(received_at ? { received_at } : {}) }, { deferAutomaticDispatch: defer });
}
function sent(w: World) { return w.sim.sentMessages(); }

it('requires explicit config opt-in and a fixed persisted epoch', () => {
  assert.equal(loadConfig({}).automatic_messaging?.enabled, false);
  assert.throws(() => loadConfig({ AUTOMATIC_MESSAGING_ENABLED: 'true' }), /CUTOVER/);
  const w = setup();
  initializeAutomaticMessaging(w.ctx);
  const restarted = createAppContext({ db: w.ctx.db, clock: w.ctx.clock, automaticMessaging: w.ctx.automaticMessaging });
  initializeAutomaticMessaging(restarted);
  assert.equal(w.ctx.db.get<{ n: number }>("SELECT count(*) AS n FROM audit_events WHERE action='automatic.activated'")?.n, 1);
  restarted.automaticMessaging = { enabled: true, cutover_at: '2026-09-12T01:00:00.000Z' };
  assert.throws(() => initializeAutomaticMessaging(restarted), /不一致/);
});

it('sends initial outreach then grounded multi-turn replies and captures only actual customer contact', async () => {
  const w = setup();
  const lead = seedSignalLead(w, { user: 'auto-journey', owner: WANG });
  const initial = await prepareOutreach(w.ctx, lead.id);
  assert.equal(initial.status, 'SENT');
  assert.ok(initial.provider_message_id);
  assert.equal(initial.approved_by, null, 'machine authority never impersonates a human');
  assert.equal(w.ctx.db.get("SELECT id FROM audit_events WHERE entity_id=? AND action='outreach.approved'", initial.id), undefined);
  w.ctx.clock.advance({ minutes: 10 });
  const answer = await inbound(w, 'auto-journey', '35L现在什么价？');
  assert.equal(answer.reply_draft?.status, 'sent');
  assert.match(answer.reply_draft!.content, /指导价/);
  assert.match(answer.reply_draft!.content, /是否需要顾问继续跟进/);
  assert.deepEqual(w.ctx.db.table('leads').require(lead.id).contact, {});
  w.ctx.clock.advance({ minutes: 10 });
  const captured = await inbound(w, 'auto-journey', '电话13800138000，微信buyer_123');
  assert.equal(captured.lead.contact.phone, '13800138000');
  assert.equal(captured.lead.contact.wechat, 'buyer_123');
  assert.equal(captured.lead.contact.source_message_id, captured.message.id);
  assert.doesNotMatch(captured.reply_draft!.content, /是否需要顾问继续跟进/);
  w.ctx.clock.advance({ minutes: 10 });
  const follow = await inbound(w, 'auto-journey', '35L白外红内还有现车吗？');
  assert.equal(follow.reply_draft?.status, 'sent');
  assert.match(follow.reply_draft!.content, /现车/);
  assert.doesNotMatch(follow.reply_draft!.content, /是否需要顾问继续跟进/);
  const count = sent(w).length;
  await dispatchAutomaticMessages(w.ctx, w.accountId);
  assert.equal(sent(w).length, count);
  assert.equal(w.ctx.db.get<{ n: number }>("SELECT count(*) AS n FROM audit_events WHERE action='automatic.authorized'")?.n, count);
});

it('preserves default review behavior, explicit DISABLED, ownership and sales duty', async () => {
  const w = setup(false);
  const lead = seedSignalLead(w, { user: 'manual-mode', owner: WANG });
  const old = await prepareOutreach(w.ctx, lead.id);
  assert.equal(old.status, 'READY_FOR_REVIEW');
  assert.equal(sent(w).length, 0);
  w.ctx.automaticMessaging!.enabled = true;
  w.ctx.db.table('xhs_accounts').update(w.accountId, { outreach_approval_policy: 'DISABLED' });
  assert.match(automaticMessageEligibility(w.ctx, { kind: 'outreach', id: old.id }).reason, /DISABLED/);
  await dispatchAutomaticMessages(w.ctx, w.accountId);
  assert.equal(sent(w).length, 0);
  w.ctx.db.table('xhs_accounts').update(w.accountId, { outreach_approval_policy: 'REVIEW_REQUIRED', duties: [] });
  assert.match(automaticMessageEligibility(w.ctx, { kind: 'outreach', id: old.id }).reason, /销售职责/);
  w.ctx.db.table('xhs_accounts').update(w.accountId, { duties: ['sales'] });
  w.ctx.db.table('lead_assignments').update(old.assignment_id!, { active: false });
  assert.match(automaticMessageEligibility(w.ctx, { kind: 'outreach', id: old.id }).reason, /负责账号/);
});

it('excludes pending backlog, old source signals and historical provider inbound at cutover', async () => {
  const w = setup(false);
  const lead = seedSignalLead(w, { user: 'backlog', owner: WANG });
  const draft = await prepareOutreach(w.ctx, lead.id);
  w.ctx.clock.advance({ seconds: 1 });
  w.ctx.automaticMessaging = { enabled: true, cutover_at: w.ctx.clock.iso() };
  w.ctx.clock.advance({ seconds: 1 });
  assert.equal(automaticMessageEligibility(w.ctx, { kind: 'outreach', id: draft.id }).status, 'excluded');
  const oldInbound = await inbound(w, 'backlog', '35L现在什么价？', false, '2026-09-12T01:00:00.000Z');
  assert.ok(oldInbound.reply_draft);
  assert.equal(automaticMessageEligibility(w.ctx, { kind: 'reply', id: oldInbound.reply_draft.id }).status, 'excluded');
  await dispatchAutomaticMessages(w.ctx, w.accountId);
  assert.equal(sent(w).length, 0);
});

it('ingests the whole provider batch before sending only its latest context; overlap never repeats', async () => {
  const w = setup();
  seedSignalLead(w, { user: 'batch', owner: WANG });
  wrap(w, { listInboundMessages: async () => ({ ok: true, data: [
    { account_id: w.accountId, from_user_id: 'batch', from_nickname: '客户', provider_message_id: 'batch-1', content: '35L现在什么价？', sent_at: w.ctx.clock.iso() },
    { account_id: w.accountId, from_user_id: 'batch', from_nickname: '客户', provider_message_id: 'batch-2', content: '35L白外红内有现车吗？', sent_at: w.ctx.clock.iso() },
  ] }) });
  const result = await pollInbox(w.ctx, w.accountId);
  assert.equal(result.processed, 2);
  assert.equal(sent(w).length, 1);
  assert.match(sent(w)[0]!.text, /现车/);
  assert.equal((await pollInbox(w.ctx, w.accountId)).processed, 0);
  assert.equal(sent(w).length, 1);
});

it('resumes confirmed retryable/not-submitted work after restart, while unavailable capability never fabricates delivery', async () => {
  const w = setup(true, false);
  seedSignalLead(w, { user: 'resume', owner: WANG });
  const result = await inbound(w, 'resume', '35L现在什么价？');
  assert.equal(result.reply_draft?.status, 'draft');
  assert.equal(sent(w).length, 0);
  assert.ok(w.ctx.db.get("SELECT id FROM audit_events WHERE action='reply.send_unavailable' AND entity_id=?", result.reply_draft!.id));
  const restarted = createAppContext({ db: w.ctx.db, clock: w.ctx.clock, xhs: w.sim, automaticMessaging: w.ctx.automaticMessaging });
  let attempts = 0;
  const proxy = Object.create(w.sim) as XhsProvider;
  proxy.capabilities = async id => { const report = await w.sim.capabilities(id); report.capabilities.send_messages = { capability: 'send_messages', status: 'AVAILABLE', reason: 'test available' }; return report; };
  proxy.sendMessage = async () => ++attempts === 1 ? { ok: false, status: 'UNAVAILABLE', reason: 'not submitted', retryable: true } : { ok: true, data: { provider_message_id: 'restart-receipt' } };
  restarted.xhs = proxy;
  await dispatchAutomaticMessages(restarted, w.accountId);
  await dispatchAutomaticMessages(restarted, w.accountId);
  assert.equal(attempts, 2);
  assert.equal(w.ctx.db.table('conversation_messages').require(result.reply_draft!.id).provider_message_id, 'restart-receipt');
  await dispatchAutomaticMessages(restarted, w.accountId);
  assert.equal(attempts, 2);
});

it('never retries thrown, receipt-free or explicitly unknown submissions, including after restart', async () => {
  for (const outcome of ['throw', 'no-receipt', 'unknown']) {
    const w = setup();
    seedSignalLead(w, { user: outcome, owner: WANG });
    let attempts = 0;
    wrap(w, { sendMessage: async () => { attempts++; if (outcome === 'throw') throw new Error('interrupted'); return outcome === 'no-receipt' ? { ok: true, data: { provider_message_id: '' } } : { ok: false, status: 'REQUIRES_REVIEW', reason: 'unknown', retryable: false }; } });
    const r = await inbound(w, outcome, '35L现在什么价？');
    const restarted = createAppContext({ db: w.ctx.db, clock: w.ctx.clock, xhs: w.ctx.xhs, automaticMessaging: w.ctx.automaticMessaging });
    await dispatchAutomaticMessages(restarted, w.accountId);
    assert.equal(attempts, 1);
    assert.equal(r.reply_draft?.status, 'draft');
    assert.equal(automaticMessageEligibility(restarted, { kind: 'reply', id: r.reply_draft!.id }).status, 'handed_off');
  }
});

it('durably excludes overlapping dispatch and explicit sends on the same account', async () => {
  const w = setup();
  seedSignalLead(w, { user: 'race', owner: WANG });
  const r = await inbound(w, 'race', '35L现在什么价？', true);
  let release!: () => void;
  const pause = new Promise<void>(resolve => { release = resolve; });
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  let attempts = 0;
  wrap(w, { sendMessage: async () => { attempts++; entered(); await pause; return { ok: true, data: { provider_message_id: 'race-receipt' } }; } });
  const first = dispatchAutomaticMessages(w.ctx, w.accountId);
  await started;
  await dispatchAutomaticMessages(w.ctx, w.accountId);
  await assert.rejects(sendAutomaticReply(w.ctx, r.reply_draft!.id));
  const restarted = createAppContext({ db: w.ctx.db, clock: w.ctx.clock, xhs: w.ctx.xhs, automaticMessaging: w.ctx.automaticMessaging });
  await dispatchAutomaticMessages(restarted, w.accountId);
  release();
  await first;
  assert.equal(attempts, 1);
});

it('retains DNC/rate guards and never repeats a contact invitation after refusal', async () => {
  const w = setup();
  const lead = seedSignalLead(w, { user: 'refusal', owner: WANG });
  const first = await inbound(w, 'refusal', '35L现在什么价？');
  assert.equal(first.reply_draft?.status, 'sent');
  w.ctx.clock.advance({ minutes: 10 });
  await inbound(w, 'refusal', '不方便留电话，还是在这里聊');
  w.ctx.clock.advance({ minutes: 10 });
  const later = await inbound(w, 'refusal', '35L还有现车吗？');
  assert.doesNotMatch(later.reply_draft!.content, /是否需要顾问继续跟进/);
  assert.equal(later.reply_draft?.status, 'sent');
  seedSuppression(w.ctx, lead.platform_user_id);
  const count = sent(w).length;
  await inbound(w, 'refusal', '35L现在什么价？');
  assert.equal(sent(w).length, count);
});

it('hands off complaints, bargaining, missing knowledge and ambiguous contact; safe clarification can send', async () => {
  for (const [user, content] of [['complaint', '我要投诉你们'], ['bargain', '还能再便宜点吗'], ['missing', '质保有哪些特殊要求？'], ['ambiguous', '电话13800138000或者13900139000']] as const) {
    const w = setup();
    seedSignalLead(w, { user, owner: WANG });
    const r = await inbound(w, user, content);
    assert.equal(r.conversation.needs_human, true, content);
    assert.equal(sent(w).length, 0, content);
  }
  const w = setup();
  seedSignalLead(w, { user: 'clarification', owner: WANG });
  const r = await inbound(w, 'clarification', '不看i3了，新的车型还没确定，价格多少？');
  assert.equal(r.reply_draft?.status, 'sent');
  assert.match(r.reply_draft!.content, /确认/);
});

it('rechecks latest inbound and DISABLED after awaiting capability, before any submission', async () => {
  for (const change of ['inbound', 'disabled', 'dealer-disabled']) {
    const w = setup();
    seedSignalLead(w, { user: 'cap-race', owner: WANG });
    const first = await inbound(w, 'cap-race', '35L现在什么价？', true);
    let changed = false;
    wrap(w, { capabilities: async accountId => {
      const report = await w.sim.capabilities(accountId);
      if (!changed) {
        changed = true;
        if (change === 'inbound') await inbound(w, 'cap-race', '35L还有白外红内吗？', true);
        else if (change === 'disabled') w.ctx.db.table('xhs_accounts').update(w.accountId, { outreach_approval_policy: 'DISABLED' });
        else {
          w.ctx.db.table('xhs_accounts').update(w.accountId, { outreach_approval_policy: 'REVIEW_REQUIRED' });
          setDealerSetting(w, { outreach_approval_policy: 'DISABLED' });
        }
      }
      return report;
    } });
    await dispatchAutomaticMessages(w.ctx, w.accountId);
    assert.equal(sent(w).length, 0);
    assert.equal(w.ctx.db.table('conversation_messages').require(first.reply_draft!.id).status, 'draft');
  }
});

it('enforces shared outreach/reply rate and daily budget, including delayed reply delivery times', async () => {
  const w = setup();
  seedSignalLead(w, { user: 'budget', owner: WANG });
  setDealerSetting(w, { daily_outreach_limit: 1, min_outreach_interval_minutes: 5 });
  const first = await inbound(w, 'budget', '35L现在什么价？');
  const second = await inbound(w, 'budget', '35L还有现车吗？');
  assert.equal(first.reply_draft?.status, 'sent');
  assert.equal(second.reply_draft?.status, 'draft');
  assert.match(automaticMessageEligibility(w.ctx, { kind: 'reply', id: second.reply_draft!.id }).reason, /上限/);
  const another = seedSignalLead(w, { user: 'outreach-budget', owner: WANG });
  await prepareOutreach(w.ctx, another.id);
  assert.equal(sent(w).length, 1);
  w.ctx.clock.advance({ days: 1 });
  await dispatchAutomaticMessages(w.ctx, w.accountId);
  assert.equal(sent(w).length, 2);
});

it('does not retry an unknown outreach, and safe outreach retries retain machine evidence without human approval', async () => {
  const w = setup();
  const lead = seedSignalLead(w, { user: 'outreach-retry', owner: WANG });
  let attempts = 0;
  wrap(w, { sendMessage: async () => ++attempts === 1 ? { ok: false, status: 'UNAVAILABLE', retryable: true, reason: 'not submitted' } : { ok: true, data: { provider_message_id: 'outreach-retry-receipt' } } });
  const pending = await prepareOutreach(w.ctx, lead.id);
  assert.equal(pending.status, 'APPROVED');
  assert.equal(pending.approved_by, null);
  const restarted = createAppContext({ db: w.ctx.db, clock: w.ctx.clock, xhs: w.ctx.xhs, automaticMessaging: w.ctx.automaticMessaging });
  await dispatchAutomaticMessages(restarted, w.accountId);
  assert.equal(attempts, 2);
  assert.equal(w.ctx.db.table('outreach').require(pending.id).status, 'SENT');
  const u = setup();
  const other = seedSignalLead(u, { user: 'outreach-unknown', owner: WANG });
  let unknownAttempts = 0;
  wrap(u, { sendMessage: async () => { unknownAttempts++; throw new Error('unknown'); } });
  const unknown = await prepareOutreach(u.ctx, other.id);
  await dispatchAutomaticMessages(u.ctx, u.accountId);
  await assert.rejects(sendAutomaticOutreach(u.ctx, unknown.id));
  assert.equal(unknownAttempts, 1);
});

import { archiveKnowledgeDocument, publishKnowledgeDocument, saveKnowledgeDocument } from '../../../src/skills/operations/dealer-brain/index.ts';
function publishWarranty(w: World, content: string) {
  const doc = saveKnowledgeDocument(w.ctx, w.dealerId, { scope: 'brand', brand: 'BMW', model: 'i3', topic: 'warranty', title: '质保', content, source: '官方手册', source_locator: 'manual#warranty' }, 'operator:test');
  publishKnowledgeDocument(w.ctx, w.dealerId, doc.id, 'operator:test');
  return doc;
}

it('refuses stale managed evidence during capability await and hands off real source conflicts', async () => {
  const w = setup();
  seedSignalLead(w, { user: 'stale-source', owner: WANG });
  const source = publishWarranty(w, '保修按当前官方手册执行。');
  const r = await inbound(w, 'stale-source', '宝马i3质保怎么样？', true);
  assert.ok(r.reply_draft);
  let changed = false;
  wrap(w, { capabilities: async accountId => {
    const report = await w.sim.capabilities(accountId);
    if (!changed) { changed = true; archiveKnowledgeDocument(w.ctx, w.dealerId, source.id, 'operator:test'); }
    return report;
  } });
  await dispatchAutomaticMessages(w.ctx, w.accountId);
  assert.equal(sent(w).length, 0);
  assert.match(automaticMessageEligibility(w.ctx, { kind: 'reply', id: r.reply_draft.id }).reason, /知识已更新或过期/);
  const c = setup();
  seedSignalLead(c, { user: 'conflict-source', owner: WANG });
  publishWarranty(c, '电池保修按当前配置手册执行。');
  publishWarranty(c, '本配置电池保修不适用。');
  const conflict = await inbound(c, 'conflict-source', '宝马i3质保怎么样？');
  assert.equal(conflict.conversation.needs_human, true);
  assert.match(conflict.reply_draft!.content, /资料有冲突/);
  assert.equal(sent(c).length, 0);
});

import { backup } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
it('reopens a persisted SQLite file and retries only known non-submission without duplicating receipts', async () => {
  const w = setup();
  seedSignalLead(w, { user: 'file-restart', owner: WANG });
  let attempts = 0;
  wrap(w, { sendMessage: async () => ++attempts === 1 ? { ok: false, status: 'UNAVAILABLE', retryable: true, reason: 'known non-submission' } : { ok: true, data: { provider_message_id: 'file-receipt' } } });
  const r = await inbound(w, 'file-restart', '35L现在什么价？');
  const dir = mkdtempSync(join(tmpdir(), 'automatic-messages-'));
  const file = join(dir, 'test.db');
  await backup(w.ctx.db.raw, file);
  w.ctx.db.close();
  const restarted = createAppContext({ dbPath: file, clock: w.ctx.clock, xhs: w.ctx.xhs, automaticMessaging: w.ctx.automaticMessaging });
  try {
    await dispatchAutomaticMessages(restarted, w.accountId);
    await dispatchAutomaticMessages(restarted, w.accountId);
    assert.equal(attempts, 2);
    assert.equal(restarted.db.table('conversation_messages').require(r.reply_draft!.id).provider_message_id, 'file-receipt');
    assert.equal(restarted.db.get<{ n: number }>("SELECT count(*) AS n FROM audit_events WHERE action='automatic.activated'")?.n, 1);
  } finally { restarted.db.close(); rmSync(dir, { recursive: true, force: true }); }
});

import { createRuntime } from '../../../src/app/bootstrap.ts';
it('drains through the independent 60-second runtime loop with the general scheduler disabled', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const w = setup();
  for (const account of w.ctx.db.table('xhs_accounts').findMany({})) if (account.id !== w.accountId) w.ctx.db.table('xhs_accounts').update(account.id, { duties: [] });
  seedSignalLead(w, { user: 'runtime-loop', owner: WANG });
  await inbound(w, 'runtime-loop', '35L现在什么价？', true);
  const config = loadConfig({ APP_ENV: 'test', DATABASE_PATH: ':memory:', SCHEDULER_ENABLED: 'false', AUTOMATIC_MESSAGING_ENABLED: 'true', AUTOMATIC_MESSAGING_CUTOVER_AT: w.ctx.automaticMessaging!.cutover_at! });
  const runtime = await createRuntime(config, { db: w.ctx.db, clock: w.ctx.clock, xhs: w.ctx.xhs, logger: silentLogger });
  try {
    assert.equal(runtime.config.scheduler.enabled, false);
    assert.equal(sent(w).length, 0);
    t.mock.timers.tick(60_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(sent(w).length, 1);
    t.mock.timers.tick(60_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(sent(w).length, 1);
  } finally { await runtime.close(); }
});

it('dealer DISABLED independently blocks automatic reply and outreach despite account REVIEW_REQUIRED', async () => {
  const w = setup(false);
  const lead = seedSignalLead(w, { user: 'dealer-disabled', owner: WANG });
  const outreach = await prepareOutreach(w.ctx, lead.id);
  w.ctx.automaticMessaging!.enabled = true;
  w.ctx.db.table('xhs_accounts').update(w.accountId, { outreach_approval_policy: 'REVIEW_REQUIRED' });
  setDealerSetting(w, { outreach_approval_policy: 'DISABLED' });
  await dispatchAutomaticMessages(w.ctx, w.accountId);
  assert.equal(sent(w).length, 0);
  assert.match(automaticMessageEligibility(w.ctx, { kind: 'outreach', id: outreach.id }).reason, /门店.*DISABLED/);
  await assert.rejects(sendAutomaticOutreach(w.ctx, outreach.id), /门店.*DISABLED/);
  const reply = await inbound(w, 'dealer-disabled', '35L还有现车吗？');
  assert.equal(reply.reply_draft?.status, 'draft');
  assert.match(automaticMessageEligibility(w.ctx, { kind: 'reply', id: reply.reply_draft!.id }).reason, /门店.*DISABLED/);
  await assert.rejects(sendAutomaticReply(w.ctx, reply.reply_draft!.id), /门店.*DISABLED/);
  assert.equal(sent(w).length, 0);
});

import { newId } from '../../../src/core/ids.ts';
it('counts one actual delivered opt-in across formal/casual voice and never invents a card capability', async () => {
  for (const casual of [true, false]) {
    const w = setup();
    const user = casual ? 'casual-follow-up' : 'formal-follow-up';
    seedSignalLead(w, { user, owner: WANG });
    w.ctx.db.table('account_voice_profiles').insert({
      id: newId('voice'), account_id: w.accountId, dealer_id: w.dealerId,
      sample_count: 4, sample_note_ids: ['voice-note'],
      metrics: { sample_count: 4, you_casual_share: casual ? 1 : 0, you_formal_share: casual ? 0 : 1 } as never,
      rules: [], vocabulary: { openers: [], closers: [], cta_phrases: [], tags: [], phrases: [], emojis: [] },
      examples: [], avoid: [], engine: 'rules', analyzed_at: w.ctx.clock.iso(), newest_sample_at: w.ctx.clock.iso(), created_at: w.ctx.clock.iso(), updated_at: w.ctx.clock.iso(),
    });
    const first = await inbound(w, user, '35L白外红内还有现车吗？');
    assert.equal(first.reply_draft?.status, 'sent');
    assert.match(first.reply_draft!.content, casual ? /你是否需要顾问继续跟进/ : /您是否需要顾问继续跟进/);
    assert.equal(first.reply_draft!.grounding?.follow_up_invitation, 'voluntary_follow_up');
    assert.doesNotMatch(first.reply_draft!.content, /留资卡|名片|微信|电话|加我|http/);
    w.ctx.clock.advance({ minutes: 10 });
    const next = await inbound(w, user, '35L现在什么价？');
    assert.equal(next.reply_draft?.status, 'sent');
    assert.doesNotMatch(next.reply_draft!.content, /是否需要顾问继续跟进/);
    assert.equal(next.reply_draft!.grounding?.follow_up_invitation, undefined);
    assert.equal(sent(w).filter(m => m.text.includes('是否需要顾问继续跟进')).length, 1);
    const persisted = createAppContext({ db: w.ctx.db, clock: w.ctx.clock, xhs: w.ctx.xhs, automaticMessaging: w.ctx.automaticMessaging });
    w.ctx.clock.advance({ minutes: 10 });
    const contact = await processInboundMessage(persisted, { account_id: w.accountId, platform_user_id: user, source: 'provider', content: '电话13800138000，微信buyer_123', provider_message_id: `${user}-contact` });
    assert.equal(contact.lead.contact.phone, '13800138000');
    assert.equal(contact.lead.contact.wechat, 'buyer_123');
    assert.doesNotMatch(contact.reply_draft!.content, /是否需要顾问继续跟进|留资卡/);
  }
});

import { seedOutreach } from '../../helpers/fixtures.ts';
it('advances a durable bounded cursor past over250 excluded/handoff rows to later eligible work', async () => {
  const w = setup();
  const excluded = seedSignalLead(w, { user: 'retained-history', owner: WANG });
  const handedOff = seedSignalLead(w, { user: 'retained-handoff', owner: WANG });
  w.ctx.db.table('lead_signals').update(excluded.primary_signal_id!, { signal_at: w.ctx.automaticMessaging!.cutover_at!, created_at: w.ctx.automaticMessaging!.cutover_at! });
  w.ctx.db.table('leads').update(handedOff.id, { suppressed: true });
  const retained: string[] = [];
  for (const lead of [excluded, handedOff]) {
    const assignment = w.ctx.db.table('lead_assignments').findOne({ lead_id: lead.id, active: true })!;
    for (let i = 0; i < 130; i++) retained.push(seedOutreach(w.ctx, { lead_id: lead.id, account_id: w.accountId, assignment_id: assignment.id, status: 'READY_FOR_REVIEW', kind: 'follow_up' }).id);
  }
  assert.equal(automaticMessageEligibility(w.ctx, { kind: 'outreach', id: retained[0]! }).status, 'excluded');
  assert.equal(automaticMessageEligibility(w.ctx, { kind: 'outreach', id: retained[130]! }).status, 'handed_off');
  w.ctx.clock.advance({ seconds: 1 });
  seedSignalLead(w, { user: 'beyond-page', owner: WANG });
  const fresh = await inbound(w, 'beyond-page', '35L白外红内还有现车吗？', true);
  await dispatchAutomaticMessages(w.ctx, w.accountId);
  assert.equal(sent(w).length, 0, 'a bounded scan inspects at most250 rows per turn');
  const savedCursor = w.ctx.db.get<{ details: string }>("SELECT details FROM audit_events WHERE action='automatic.scan_checkpoint' AND entity_id=? ORDER BY rowid DESC LIMIT 1", w.accountId);
  assert.ok(JSON.parse(savedCursor!.details).cursor);
  const restarted = createAppContext({ db: w.ctx.db, clock: w.ctx.clock, xhs: w.ctx.xhs, automaticMessaging: w.ctx.automaticMessaging });
  await dispatchAutomaticMessages(restarted, w.accountId);
  assert.equal(sent(w).length, 1, 'a restart continues the next page rather than rescanning the held prefix');
  assert.equal(restarted.db.table('conversation_messages').require(fresh.reply_draft!.id).status, 'sent');
  for (const id of retained) assert.equal(restarted.db.table('outreach').require(id).status, 'READY_FOR_REVIEW');
  await dispatchAutomaticMessages(restarted, w.accountId);
  assert.equal(sent(w).length, 1);
});

it('dispatches a just-checked customer behind more than 250 unrelated candidates', async () => {
  const w = setup();
  const unrelated = seedSignalLead(w, { user: 'not-this-poll', owner: WANG });
  const assignment = w.ctx.db.table('lead_assignments').findOne({ lead_id: unrelated.id, active: true })!;
  for (let i = 0; i < 260; i++) seedOutreach(w.ctx, { lead_id: unrelated.id, account_id: w.accountId, assignment_id: assignment.id, status: 'READY_FOR_REVIEW', kind: 'follow_up' });
  w.ctx.clock.advance({ seconds: 1 });
  seedSignalLead(w, { user: 'checked-this-poll', owner: WANG });
  const fresh = await inbound(w, 'checked-this-poll', '35L白外红内还有现车吗？', true);
  await dispatchAutomaticMessages(w.ctx, w.accountId, 10, ['checked-this-poll']);
  assert.equal(sent(w).length, 1);
  assert.equal(w.ctx.db.table('conversation_messages').require(fresh.reply_draft!.id).status, 'sent');
});

it('holds pending automatic replies when a runtime inbox read fails', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const w = setup();
  for (const account of w.ctx.db.table('xhs_accounts').findMany({})) if (account.id !== w.accountId) w.ctx.db.table('xhs_accounts').update(account.id, { duties: [] });
  seedSignalLead(w, { user: 'unread-context', owner: WANG });
  await inbound(w, 'unread-context', '35L现在什么价？', true);
  wrap(w, { listInboundMessages: async () => ({ ok: false, status: 'UNAVAILABLE', reason: 'private payload' }) });
  const config = loadConfig({ APP_ENV: 'test', DATABASE_PATH: ':memory:', AUTOMATIC_MESSAGING_ENABLED: 'true', AUTOMATIC_MESSAGING_CUTOVER_AT: w.ctx.automaticMessaging!.cutover_at! });
  const runtime = await createRuntime(config, { db: w.ctx.db, clock: w.ctx.clock, xhs: w.ctx.xhs, logger: silentLogger });
  try {
    t.mock.timers.tick(60_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(sent(w).length, 0);
  } finally { await runtime.close(); }
});

it('continues a simulated inbox beyond six turns across restart, captures contact, and honors refusal', async () => {
  const w = setup();
  const user = 'long-conversation';
  const questions = Array.from({ length: 8 }, (_, i) => i % 2 === 0 ? '35L现在什么价？' : '35L白外红内还有现车吗？');
  const scripts = [...questions, '我的手机号13800138000，微信buyer_123', '别再联系我了', '35L现在什么价？'];
  w.sim = new SimulationXhsProvider(w.ctx.clock, { notes: [], profiles: [], inbox_scripts: scripts.map((content, i) => ({
    from_user_id: user, to_account_platform_id: w.accountId, delay_minutes: i + 1, content,
  })) }, { receive_messages: true, send_messages: true });
  w.ctx.xhs = w.sim;
  setDealerSetting(w, { max_ai_conversation_turns: 6 });
  const lead = seedSignalLead(w, { user, owner: WANG });
  w.sim.recordManualContact(w.accountId, user);
  const dir = mkdtempSync(join(tmpdir(), 'inbox-long-conversation-'));
  const path = join(dir, 'inbox.db');
  let ctx = w.ctx as ReturnType<typeof createAppContext>;
  try {
    for (let i = 0; i < scripts.length; i++) {
      if (i === 6) {
        ctx.db.run('VACUUM INTO ?', path);
        ctx.db.close();
        ctx = createAppContext({ dbPath: path, clock: w.ctx.clock, xhs: w.sim, automaticMessaging: w.ctx.automaticMessaging });
      }
      w.ctx.clock.advance({ minutes: 1 });
      const batch = await pollInbox(ctx, w.accountId);
      assert.equal(batch.processed, 1, batch.reason);
      assert.equal((await pollInbox(ctx, w.accountId)).processed, 0);
      if (i < questions.length) assert.equal(sent(w).length, i + 1, `question ${i + 1}`);
    }
    const captured = ctx.db.table('leads').require(lead.id);
    assert.equal(captured.contact.phone, '13800138000');
    assert.equal(captured.contact.wechat, 'buyer_123');
    assert.equal(captured.suppressed, true);
    const messages = sent(w);
    assert.equal(messages.length, questions.length + 1, 'only the eight answers and the contact acknowledgment');
    const delivered = ctx.db.table('conversation_messages').findMany({ direction: 'outbound', status: 'sent' });
    assert.equal(new Set(delivered.map(message => message.provider_message_id)).size, messages.length);
    assert.equal(delivered.filter(message => message.grounding?.follow_up_invitation === 'voluntary_follow_up').length, 1);
  } finally {
    ctx.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('keeps pending replies held after partial ingestion until a complete replay commits', async () => {
  const w = setup();
  const user = 'partial-inbox-context';
  seedSignalLead(w, { user, owner: WANG });
  const old = await inbound(w, user, '35L现在什么价？', true);
  w.ctx.clock.advance({ minutes: 1 });
  const fresh = { account_id: w.accountId, provider_message_id: 'latest', from_user_id: user, from_nickname: null, content: '35L白外红内还有现车吗？', sent_at: w.ctx.clock.iso() };
  let partial = true;
  wrap(w, { listInboundMessages: async () => ({ ok: true, data: partial ? [fresh, { ...fresh, account_id: 'foreign' }] : [fresh] }) });
  const failed = await pollInbox(w.ctx, w.accountId);
  assert.equal(failed.status, 'UNAVAILABLE');
  assert.equal(failed.processed, 1);
  assert.equal(sent(w).length, 0);
  await dispatchAutomaticMessages(w.ctx, w.accountId);
  assert.equal(sent(w).length, 0);
  partial = false;
  assert.equal((await pollInbox(w.ctx, w.accountId)).processed, 0);
  assert.equal(sent(w).length, 1);
  assert.match(sent(w)[0].text, /现车/);
  assert.equal(w.ctx.db.table('conversation_messages').require(old.reply_draft!.id).status, 'draft');
});

it('holds a committed reply after interruption between inbound messages until complete replay', async () => {
  const w = setup();
  const user = 'interrupted-batch';
  const dir = mkdtempSync(join(tmpdir(), 'inbox-interrupted-batch-'));
  const path = join(dir, 'inbox.db');
  let restarted: ReturnType<typeof createAppContext> | undefined;
  try {
    seedSignalLead(w, { user, owner: WANG });
    assert.equal((await pollInbox(w.ctx, w.accountId)).status, 'AVAILABLE');
    w.ctx.clock.advance({ minutes: 1 });
    const first = {
      account_id: w.accountId, provider_message_id: 'interrupted-first', from_user_id: user,
      from_nickname: null, content: '35L现在什么价？', sent_at: w.ctx.clock.iso(),
    };
    w.ctx.clock.advance({ minutes: 1 });
    const second = {
      ...first, provider_message_id: 'interrupted-second', content: '35L白外红内还有现车吗？', sent_at: w.ctx.clock.iso(),
    };
    wrap(w, { listInboundMessages: async () => ({ ok: true, data: [first, {
      ...second,
      get account_id(): string {
        // Capture durable state after the first message commits and before the second starts.
        w.ctx.db.run('VACUUM INTO ?', path);
        throw new Error('simulated process interruption');
      },
    }] }) });
    assert.equal((await pollInbox(w.ctx, w.accountId)).status, 'UNAVAILABLE');
    assert.equal(sent(w).length, 0);
    w.ctx.xhs.listInboundMessages = async () => ({ ok: true, data: [first, second] });
    restarted = createAppContext({ dbPath: path, clock: w.ctx.clock, xhs: w.ctx.xhs, automaticMessaging: w.ctx.automaticMessaging });
    assert.equal(restarted.db.table('conversation_messages').count({ direction: 'inbound' }), 1);
    assert.equal(restarted.db.table('conversation_messages').count({ direction: 'outbound', status: 'draft' }), 1);
    await dispatchAutomaticMessages(restarted, w.accountId);
    assert.equal(sent(w).length, 0, 'an independent dispatch must wait for a complete replay');
    assert.equal((await pollInbox(restarted, w.accountId, { respectBackoff: true })).processed, 1);
    assert.equal(sent(w).length, 1);
    assert.match(sent(w)[0].text, /现车/);
    assert.equal((await pollInbox(restarted, w.accountId)).processed, 0);
    assert.equal(sent(w).length, 1);
  } finally {
    restarted?.db.close();
    w.ctx.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('a healthy peer read cannot release another peer hold across restart', async () => {
  const w = setup();
  seedSignalLead(w, { user: 'peer-a', owner: WANG });
  seedSignalLead(w, { user: 'peer-b', owner: WANG });
  const a = await inbound(w, 'peer-a', '35L现在什么价？', true);
  const b = await inbound(w, 'peer-b', '35L现在什么价？', true);
  wrap(w, { mode: 'live' });
  assert.equal(automaticMessageEligibility(w.ctx, { kind: 'reply', id: a.reply_draft!.id }).status, 'waiting', 'live recipients require coverage even before their first poll');
  wrap(w, { listInboundMessages: async () => ({ ok: false, status: 'UNAVAILABLE', reason: 'peer failed', coverage: {
    requested_peer_ids: ['peer-a','peer-b'], checked_peer_ids: [], failed_peer_ids: ['peer-a'], checked_at: w.ctx.clock.iso(),
  } }) });
  await pollInbox(w.ctx, w.accountId);
  wrap(w, { listInboundMessages: async () => ({ ok: true, data: [], coverage: {
    requested_peer_ids: ['peer-a','peer-b'], checked_peer_ids: ['peer-b'], failed_peer_ids: [], checked_at: w.ctx.clock.iso(),
  } }) });
  await pollInbox(w.ctx, w.accountId);
  assert.equal(w.ctx.db.table('conversation_messages').require(a.reply_draft!.id).status, 'draft');
  assert.equal(w.ctx.db.table('conversation_messages').require(b.reply_draft!.id).status, 'sent');
  const restarted = createAppContext({ db: w.ctx.db, clock: w.ctx.clock, xhs: w.ctx.xhs, automaticMessaging: w.ctx.automaticMessaging });
  assert.equal(automaticMessageEligibility(restarted, { kind: 'reply', id: a.reply_draft!.id }).status, 'waiting');
  assert.ok(inboxPeerHoldReason(restarted, w.accountId, 'new-peer'));
  assert.equal(inboxPeerHoldReason(restarted, w.accountId, 'peer-b'), null);
  w.ctx.clock.advance({ minutes: 6 });
  assert.ok(inboxPeerHoldReason(restarted, w.accountId, 'peer-b'));
  wrap(w, { listInboundMessages: async () => ({ ok: false, status: 'REQUIRES_AUTH', reason: 'auth expired' }) });
  await pollInbox(w.ctx, w.accountId);
  wrap(w, { listInboundMessages: async () => ({ ok: true, data: [], coverage: {
    requested_peer_ids: ['peer-a','peer-b'], checked_peer_ids: ['peer-b'], failed_peer_ids: [], checked_at: w.ctx.clock.iso(),
  } }) });
  await pollInbox(w.ctx, w.accountId);
  assert.ok(inboxPeerHoldReason(restarted, w.accountId, 'peer-a'));
  assert.equal(inboxPeerHoldReason(restarted, w.accountId, 'peer-b'), null);
});


it('a peer-only failure after restart cannot clear interrupted ingestion for another fresh peer', async () => {
  const w = setup();
  seedSignalLead(w, { user: 'crash-a', owner: WANG });
  const a = await inbound(w, 'crash-a', '35L现在什么价？', true);
  wrap(w, { mode: 'live', listInboundMessages: async () => ({ ok: true, data: [], coverage: {
    requested_peer_ids: ['crash-a','crash-b'], checked_peer_ids: ['crash-a'], failed_peer_ids: [], checked_at: w.ctx.clock.iso(),
  } }) });
  // Keep the draft pending during the successful baseline read.
  w.ctx.automaticMessaging!.enabled = false;
  await pollInbox(w.ctx,w.accountId);
  w.ctx.automaticMessaging!.enabled = true;
  assert.equal(automaticMessageEligibility(w.ctx,{kind:'reply',id:a.reply_draft!.id}).status,'eligible');
  holdInboxUntilCompleteRead(w.ctx,w.accountId);
  // One inbound commits while the batch completion/checkpoint transaction never runs.
  const partial = await inbound(w, 'crash-a', '35L白外红内还有现车吗？', true);
  const restarted = createAppContext({ db:w.ctx.db, clock:w.ctx.clock, xhs:w.ctx.xhs, automaticMessaging:w.ctx.automaticMessaging });
  restarted.xhs.listInboundMessages = async () => ({ ok:false,status:'UNAVAILABLE',reason:'verified peer-b failure',coverage: {
    requested_peer_ids:['crash-a','crash-b'],checked_peer_ids:[],failed_peer_ids:['crash-b'],checked_at:w.ctx.clock.iso(),
  } });
  await pollInbox(restarted,w.accountId);
  assert.equal(automaticMessageEligibility(restarted,{kind:'reply',id:partial.reply_draft!.id}).status,'waiting');
});
