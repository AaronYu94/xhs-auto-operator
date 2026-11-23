import assert from 'node:assert/strict';
import { resolveKnownInboxPeers, resolvePriorityInboxPeers } from '../../../src/app/bootstrap.ts';
import { it } from 'node:test';
import { createWorker, updateWorker } from '../../../src/operator/workers.ts';
import type { XhsProvider } from '../../../src/providers/xhs/types.ts';
import { assignInboundReceiver, getActiveAssignment } from '../../../src/skills/acquisition/account-assignment/index.ts';
import { automaticMessageEligibility, dispatchAutomaticMessages } from '../../../src/skills/sales/automatic-messages.ts';
import { pollInbox, processInboundMessage } from '../../../src/skills/sales/conversation/index.ts';
import { createWorld, seedSignalLead, setDealerSetting } from '../outreach/helpers.ts';
import { seedAssignment, seedLead, seedOutreach, seedSuppression } from '../../helpers/fixtures.ts';

const QUESTION = '我想了解宝马i3，35L现在什么价？';
function setup() {
  const w = createWorld({ send_messages: true, receive_messages: true });
  const accountId = w.account('xhs-hz-sales-wang');
  const otherId = w.account('xhs-hz-sales-li');
  for (const id of [accountId, otherId]) w.ctx.db.table('xhs_accounts').update(id, { duties: ['sales'] });
  setDealerSetting(w, { min_outreach_interval_minutes: 0, daily_outreach_limit: 100, max_ai_conversation_turns: 30 });
  w.ctx.automaticMessaging = { enabled: true, cutover_at: '2026-09-12T01:59:59.000Z' };
  const input = { account_id: accountId, platform_user_id: 'first-inbound', content: QUESTION, source: 'provider' as const, provider_message_id: 'first-message' };
  return { ...w, accountId, otherId, input };
}
function wrap(w: ReturnType<typeof setup>, overrides: Partial<XhsProvider>) {
  w.ctx.xhs = Object.assign(Object.create(w.ctx.xhs) as XhsProvider, overrides);
}

it('assigns a genuinely new provider customer to its receiver and sends only after ownership and inbound commit', async () => {
  const w = setup();
  let submitted = 0;
  wrap(w, { sendMessage: async (accountId, user, text) => {
    assert.equal(w.ctx.db.raw.isTransaction, false);
    const lead = w.ctx.db.table('leads').findOne({ platform_user_id: user })!;
    assert.equal(getActiveAssignment(w.ctx, lead.id)?.account_id, accountId);
    assert.equal(w.ctx.db.table('conversation_messages').count({ direction: 'inbound' }), 1);
    assert.equal(w.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM inbox_poll_checkpoints')?.n, 0);
    submitted++;
    return w.sim.sendMessage(accountId, user, text);
  } });
  const r = await processInboundMessage(w.ctx, w.input);
  assert.ok(r.actions.includes('lead_created'));
  assert.ok(r.actions.includes('receiver_assigned'));
  assert.equal(r.reply_draft?.status, 'sent');
  assert.ok(r.reply_draft?.provider_message_id);
  assert.equal(submitted, 1);
  assert.equal(w.sim.sentMessages().length, 1);
  const owner = getActiveAssignment(w.ctx, r.lead.id)!;
  assert.equal(owner.assigned_by, 'machine:automatic-messaging');
  const audit = w.ctx.db.table('audit_events').findOne({ action: 'lead.assigned', entity_id: r.lead.id })!;
  assert.equal(audit.details.mode, 'inbound');
  const decision = w.ctx.db.table('agent_decisions').findOne({ decision_type: 'account_assignment', subject_id: r.lead.id })!;
  assert.equal(decision.inputs.message_id, r.message.id);
  assert.equal(decision.engine, 'rules');
  assert.equal(w.ctx.db.table('audit_events').count({ action: 'reply.approved' }), 0);
  assert.equal((await processInboundMessage(w.ctx, w.input)).duplicate, true);
  assert.equal(w.ctx.db.table('lead_assignments').count(), 1);
  assert.equal(w.sim.sentMessages().length, 1);
});

it('claims once across an unseeded inbox batch and overlap, dispatching only its latest context after checkpoint commit', async () => {
  const w = setup();
  wrap(w, {
    listInboundMessages: async () => ({ ok: true, data: [QUESTION, '35L白外红内有现车吗？'].map((content, i) => ({
      account_id: w.accountId, from_user_id: w.input.platform_user_id, from_nickname: null,
      provider_message_id: `batch-${i}`, content, sent_at: w.ctx.clock.iso(),
    })) }),
    sendMessage: async (accountId, user, text) => {
      assert.equal(w.ctx.db.raw.isTransaction, false);
      assert.equal(w.ctx.db.table('conversation_messages').count({ direction: 'inbound' }), 2);
      assert.equal(w.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM inbox_poll_checkpoints')?.n, 1);
      return w.sim.sendMessage(accountId, user, text);
    },
  });
  assert.equal((await pollInbox(w.ctx, w.accountId)).processed, 2);
  assert.equal(w.ctx.db.table('lead_assignments').count(), 1);
  assert.equal(w.sim.sentMessages().length, 1, JSON.stringify(w.ctx.db.table('audit_events').findMany({ action: 'automatic.dispatch_result' })));
  assert.match(w.sim.sentMessages()[0]!.text, /现车/);
  assert.equal((await pollInbox(w.ctx, w.accountId)).processed, 0);
  assert.equal(w.ctx.db.table('audit_events').count({ action: 'lead.assigned' }), 1);
  assert.equal(w.sim.sentMessages().length, 1);
});

it('requires current sales authorization for manual intake and preserves an already-authorized inbox response', async () => {
  const w = setup();
  const worker = createWorker(w.ctx, w.dealerId, {
    name: '接收私信', instructions: '', status: 'active', account_ids: [w.accountId], duties: ['sales'],
  }, 'operator:test');
  const lead = seedSignalLead(w, { user: w.input.platform_user_id, owner: 'xhs-hz-sales-wang' });
  const enteredRead = Promise.withResolvers<void>();
  const releaseRead = Promise.withResolvers<void>();
  let reads = 0;
  let submissions = 0;
  wrap(w, {
    listInboundMessages: async () => {
      reads++;
      enteredRead.resolve();
      await releaseRead.promise;
      return { ok: true, data: [{
        account_id: w.accountId, from_user_id: w.input.platform_user_id, from_nickname: null,
        provider_message_id: w.input.provider_message_id, content: QUESTION, sent_at: w.ctx.clock.iso(),
      }] };
    },
    sendMessage: async (accountId, user, content) => {
      submissions++;
      return w.sim.sendMessage(accountId, user, content);
    },
  });
  const polling = pollInbox(w.ctx, w.accountId);
  await enteredRead.promise;
  try {
    updateWorker(w.ctx, worker.id, { duties: ['discovery'] }, 'operator:test');
    const counts = () => [
      w.ctx.db.table('leads').count(), w.ctx.db.table('lead_signals').count(),
      w.ctx.db.table('conversations').count(), w.ctx.db.table('conversation_messages').count(),
      w.ctx.db.table('agent_decisions').count(), w.ctx.db.table('audit_events').count(),
    ];
    const before = counts();
    const originalLead = w.ctx.db.table('leads').require(lead.id);
    await assert.rejects(processInboundMessage(w.ctx, {
      ...w.input, source: 'manual', content: '我的微信是 customer_wx。',
    }), { code: 'account_duty_required' });
    await assert.rejects(processInboundMessage(w.ctx, w.input), { code: 'account_duty_required' });
    assert.deepEqual(counts(), before);
    assert.deepEqual(w.ctx.db.table('leads').require(lead.id), originalLead);
  } finally {
    releaseRead.resolve();
  }
  const poll = await polling;
  assert.equal(poll.status, 'AVAILABLE');
  assert.equal(poll.processed, 1);
  assert.equal(w.ctx.db.table('conversation_messages').count({ direction: 'inbound' }), 1);
  assert.equal(w.ctx.db.table('conversation_messages').findOne({ direction: 'inbound' })!.provider_message_id, w.input.provider_message_id);
  assert.equal((await pollInbox(w.ctx, w.accountId)).status, 'UNAVAILABLE');
  assert.equal(reads, 1);
  assert.equal(w.ctx.db.table('conversation_messages').count({ direction: 'outbound' }), 0);
  assert.equal(submissions, 0);
  w.ctx.db.close();
});

it('keeps one receiver under overlapping first inbound and hands the competing receiver off', async () => {
  const w = setup();
  const [first, second] = await Promise.all([
    processInboundMessage(w.ctx, w.input),
    processInboundMessage(w.ctx, { ...w.input, account_id: w.otherId }),
  ]);
  assert.equal(first.lead.id, second.lead.id);
  assert.equal(getActiveAssignment(w.ctx, first.lead.id)?.account_id, w.accountId);
  assert.equal(w.ctx.db.table('lead_assignments').count({ active: true }), 1);
  assert.equal(second.conversation.needs_human, true);
  assert.equal(second.reply_draft, null);
  // The competing inbound may invalidate the winner's in-flight snapshot; the next drain rechecks it.
  await dispatchAutomaticMessages(w.ctx, w.accountId);
  await dispatchAutomaticMessages(w.ctx, w.otherId);
  assert.equal(w.sim.sentMessages().length, 1, JSON.stringify(w.ctx.db.table('audit_events').findMany({ action: 'automatic.dispatch_result' })));
  assert.equal(w.sim.sentMessages()[0]!.account_id, w.accountId);
});

it('preserves an existing other owner, including an unavailable owner', async () => {
  for (const status of ['active', 'disabled'] as const) {
    const w = setup();
    const lead = seedLead(w.ctx, { dealer_id: w.dealerId, platform_user_id: w.input.platform_user_id });
    const owner = seedAssignment(w.ctx, { lead_id: lead.id, account_id: w.otherId });
    w.ctx.db.table('xhs_accounts').update(w.otherId, { status });
    const r = await processInboundMessage(w.ctx, w.input);
    assert.deepEqual(getActiveAssignment(w.ctx, lead.id), owner);
    assert.equal(r.reply_draft, null);
    assert.equal(r.conversation.needs_human, true);
    assert.equal(w.sim.sentMessages().length, 0);
  }
});

it('never claims a cross-dealer identity or pre-cutover/provider replay, manual input or disabled-mode customer', async () => {
  for (const scenario of ['cross-dealer', 'before', 'at', 'manual', 'disabled'] as const) {
    const w = setup();
    if (scenario === 'cross-dealer') {
      const dealerId = w.ctx.db.table('dealers').findMany().find(d => d.id !== w.dealerId)!.id;
      seedLead(w.ctx, { dealer_id: dealerId, platform_user_id: w.input.platform_user_id });
    }
    if (scenario === 'disabled') w.ctx.automaticMessaging!.enabled = false;
    const input = { ...w.input,
      ...(scenario === 'before' ? { received_at: '2026-09-12T01:00:00.000Z' } : {}),
      ...(scenario === 'at' ? { received_at: w.ctx.automaticMessaging!.cutover_at! } : {}),
      ...(scenario === 'manual' ? { source: 'manual' as const } : {}),
    };
    await processInboundMessage(w.ctx, input);
    assert.equal(w.ctx.db.table('lead_assignments').count(), 0, scenario);
    assert.equal(w.sim.sentMessages().length, 0, scenario);
    await processInboundMessage(w.ctx, input);
    assert.equal(w.ctx.db.table('lead_assignments').count(), 0, `${scenario} replay`);
  }
});

it('retains DNC, refusal, closed lead/conversation, sales duty, active account and DISABLED policy boundaries', async () => {
  for (const scenario of ['dnc', 'suppressed', 'refusal', 'WON', 'LOST', 'closed-conversation', 'duty', 'paused', 'cooldown', 'disabled-account', 'removed', 'dealer-policy', 'account-policy'] as const) {
    const w = setup();
    const lead = seedLead(w.ctx, { dealer_id: w.dealerId, platform_user_id: w.input.platform_user_id,
      ...(scenario === 'WON' || scenario === 'LOST' ? { stage: scenario } : {}), suppressed: scenario === 'suppressed' });
    if (scenario === 'dnc') seedSuppression(w.ctx, w.input.platform_user_id);
    if (scenario === 'duty') w.ctx.db.table('xhs_accounts').update(w.accountId, { duties: [] });
    if (scenario === 'paused' || scenario === 'cooldown') w.ctx.db.table('xhs_accounts').update(w.accountId, { status: scenario });
    if (scenario === 'disabled-account') w.ctx.db.table('xhs_accounts').update(w.accountId, { status: 'disabled' });
    if (scenario === 'removed') w.ctx.db.table('xhs_accounts').update(w.accountId, { removed_at: w.ctx.clock.iso() });
    if (scenario === 'dealer-policy') setDealerSetting(w, { outreach_approval_policy: 'DISABLED' });
    if (scenario === 'account-policy') w.ctx.db.table('xhs_accounts').update(w.accountId, { outreach_approval_policy: 'DISABLED' });
    if (scenario === 'closed-conversation') w.ctx.db.table('conversations').insert({ id: 'closed-conv', lead_id: lead.id, account_id: w.accountId,
      status: 'closed', slots: {}, ai_turns: 0, needs_human: false, handoff_reason: null, last_message_at: w.ctx.clock.iso(),
      created_at: w.ctx.clock.iso(), updated_at: w.ctx.clock.iso() });
    const call = processInboundMessage(w.ctx, { ...w.input, ...(scenario === 'refusal' ? { content: '别再联系我了，不感兴趣' } : {}) });
    if (scenario === 'removed' || scenario === 'duty') await assert.rejects(call, { code: 'account_duty_required' });
    else await call;
    assert.equal(getActiveAssignment(w.ctx, lead.id), undefined, scenario);
    assert.equal(w.sim.sentMessages().length, 0, scenario);
  }
});

it('rolls ownership, audits and all inbound state back on late failure, then claims and sends once on replay', async () => {
  const w = setup();
  const before = w.ctx.db.table('audit_events').count();
  const decision = w.ctx.audit.decision.bind(w.ctx.audit);
  let fail = true;
  w.ctx.audit.decision = input => {
    if (fail && input.decision_type === 'conversation_reply') {
      assert.equal(w.ctx.db.table('lead_assignments').count(), 1, 'failure occurs after ownership creation');
      throw new Error('injected late failure');
    }
    return decision(input);
  };
  await assert.rejects(processInboundMessage(w.ctx, w.input), /injected late failure/);
  for (const table of ['leads', 'lead_assignments', 'lead_signals', 'conversations', 'conversation_messages'] as const)
    assert.equal(w.ctx.db.table(table).count(), 0, table);
  assert.equal(w.ctx.db.table('audit_events').count(), before);
  assert.equal(w.sim.sentMessages().length, 0);
  fail = false;
  const replay = await processInboundMessage(w.ctx, w.input);
  assert.equal(replay.duplicate, false);
  assert.equal(replay.reply_draft?.status, 'sent');
  assert.equal(w.ctx.db.table('lead_assignments').count(), 1);
  assert.equal(w.sim.sentMessages().length, 1);
});

it('retains unknown historical contact, excludes baseline activation durably, then follows a later StoreID once', async () => {
  const w = setup();
  let fresh = false;
  const at = w.ctx.clock.iso();
  wrap(w, { listInboundMessages: async () => ({ ok: true, data: [{
    account_id: w.accountId, from_user_id: w.input.platform_user_id, from_nickname: '新客户',
    provider_message_id: 'discovered-history', content: '我想了解宝马i3，35L现在什么价？我的手机号是13800138000',
    sent_at: at, observed_at: at, timestamp_source: 'observed' as const, provider_sequence: '1', history_baseline: true,
  }, ...(fresh ? [{
    account_id: w.accountId, from_user_id: w.input.platform_user_id, from_nickname: '新客户',
    provider_message_id: 'arrived-later', content: '35L白外红内有现车吗？', sent_at: at, observed_at: at,
    timestamp_source: 'observed' as const, provider_sequence: '2', history_baseline: false, history_after: at,
  }] : [])] }) });
  assert.equal((await pollInbox(w.ctx, w.accountId)).processed, 1);
  const lead = w.ctx.db.table('leads').findOne({ platform_user_id: w.input.platform_user_id })!;
  assert.equal(lead.dealer_id, w.dealerId);
  assert.equal(lead.contact.phone, '13800138000');
  assert.equal(getActiveAssignment(w.ctx, lead.id), undefined);
  assert.equal(w.ctx.db.table('conversation_messages').count({ direction: 'outbound' }), 0);
  assert.equal(w.sim.sentMessages().length, 0);
  const audit = w.ctx.db.table('audit_events').findOne({ action: 'conversation.message_received' })!;
  assert.equal(audit.details.history_baseline, true);
  assert.equal((await pollInbox(w.ctx, w.accountId)).processed, 0);
  fresh = true;
  assert.equal((await pollInbox(w.ctx, w.accountId)).processed, 1);
  assert.equal(getActiveAssignment(w.ctx, lead.id)?.account_id, w.accountId);
  assert.equal(w.sim.sentMessages().length, 1, JSON.stringify({ decisions:w.ctx.db.table('agent_decisions').findMany({ decision_type:'conversation_reply' }), dispatch:w.ctx.db.table('audit_events').findMany({ action:'automatic.dispatch_result' }), conversations:w.ctx.db.table('conversations').findMany() }));
  assert.equal((await pollInbox(w.ctx, w.accountId)).processed, 0);
  assert.equal(w.sim.sentMessages().length, 1);
});

it('first discovered inbound with verified platform time uses actual cutover while checkpoint uses observation time', async () => {
  for (const historical of [false, true]) {
    const w = setup();
    const observedAt = w.ctx.clock.iso();
    const platformAt = historical ? '2026-09-11T00:00:00.000Z' : observedAt;
    wrap(w, { listInboundMessages: async () => ({ ok: true, data: [{
      account_id: w.accountId, from_user_id: w.input.platform_user_id, from_nickname: null,
      provider_message_id: 'first-platform-time', content: QUESTION,
      sent_at: platformAt, observed_at: observedAt, timestamp_source: 'platform', provider_sequence: '4', history_baseline: false,
    }] }) });
    assert.equal((await pollInbox(w.ctx, w.accountId)).processed, 1);
    assert.equal(w.sim.sentMessages().length, historical ? 0 : 1);
    assert.equal(w.ctx.db.get<{ last_message_at: string }>('SELECT last_message_at FROM inbox_poll_checkpoints WHERE account_id=?', w.accountId)?.last_message_at, observedAt);
    assert.equal((await pollInbox(w.ctx, w.accountId)).processed, 0);
    assert.equal(w.sim.sentMessages().length, historical ? 0 : 1);
  }
});

it('historical stranger refusal still suppresses and never acquires an automatic owner', async () => {
  const w = setup();
  const result = await processInboundMessage(w.ctx, { ...w.input, content: '不要再联系我，不感兴趣', history_baseline: true, provider_sequence: '1' });
  assert.ok(result.actions.includes('contact_suppressed'));
  assert.equal(getActiveAssignment(w.ctx, result.lead.id), undefined);
  assert.equal(w.sim.sentMessages().length, 0);
});

it('timestamp-less arrivals after restart cannot cross an unobserved activation interval', async () => {
  for (const history_after of ['2026-09-12T01:00:00.000Z', '2026-09-12T01:59:59.000Z', '2026-09-12T02:00:00.000Z']) {
    const w = setup();
    const result = await processInboundMessage(w.ctx, { ...w.input, provider_sequence: '2', history_baseline: false, history_after });
    const fresh = history_after > w.ctx.automaticMessaging!.cutover_at!;
    assert.equal(w.sim.sentMessages().length, fresh ? 1 : 0);
    assert.equal(Boolean(getActiveAssignment(w.ctx, result.lead.id)), fresh);
    const duplicate = await processInboundMessage(w.ctx, { ...w.input, provider_sequence: '2', history_baseline: false, history_after });
    assert.equal(duplicate.duplicate, true);
    assert.equal(w.sim.sentMessages().length, fresh ? 1 : 0);
  }
});


it('durable baseline evidence blocks later receiver and automatic outreach authorization', async () => {
  const w = setup();
  const result = await processInboundMessage(w.ctx, { ...w.input, history_baseline: true, provider_sequence: '1' });
  assert.equal(assignInboundReceiver(w.ctx, result.message.id), null);
  const assignment = seedAssignment(w.ctx, { lead_id: result.lead.id, account_id: w.accountId });
  const outreach = seedOutreach(w.ctx, { lead_id: result.lead.id, account_id: w.accountId, assignment_id: assignment.id, status: 'DRAFT' });
  const eligibility = automaticMessageEligibility(w.ctx, { kind: 'outreach', id: outreach.id });
  assert.equal(eligibility.status, 'excluded');
  assert.match(eligibility.reason, /首次读取的历史来信/);
  await dispatchAutomaticMessages(w.ctx, w.accountId);
  assert.equal(w.sim.sentMessages().length, 0);
});


it('active inbox scope excludes imported historical conversations and retains pending recent replies', async () => {
  const w = setup();
  const old = await processInboundMessage(w.ctx, { ...w.input, platform_user_id: 'historical-scope', history_baseline: true }, { deferAutomaticDispatch: true });
  const fresh = await processInboundMessage(w.ctx, { ...w.input, platform_user_id: 'active-scope', provider_message_id: 'active-message' }, { deferAutomaticDispatch: true });
  const cutoff = w.ctx.automaticMessaging!.cutover_at!;
  assert.deepEqual(resolveKnownInboxPeers(w.ctx.db, w.accountId).sort(), [old.lead.platform_user_id, fresh.lead.platform_user_id].sort());
  assert.deepEqual(resolvePriorityInboxPeers(w.ctx.db, w.accountId, w.ctx.clock.now(), cutoff), [fresh.lead.platform_user_id]);
  w.ctx.clock.advance({ minutes: 10 });
  assert.deepEqual(resolvePriorityInboxPeers(w.ctx.db, w.accountId, w.ctx.clock.now(), cutoff), [fresh.lead.platform_user_id], 'pending response retains freshness capacity after five minutes');
  assert.ok(fresh.reply_draft);
  w.ctx.db.table('conversation_messages').update(fresh.reply_draft.id, { status: 'sent_manually' });
  assert.deepEqual(resolvePriorityInboxPeers(w.ctx.db, w.accountId, w.ctx.clock.now(), cutoff), []);
});


it('active read capacity includes eligible first-touch outreach but excludes historical, human and disabled drafts', () => {
  const w = setup();
  const lead = seedSignalLead(w, { user: 'pending-priority', owner: 'xhs-hz-sales-wang' });
  const assignment = getActiveAssignment(w.ctx, lead.id)!;
  const outreach = seedOutreach(w.ctx, { lead_id: lead.id, account_id: w.accountId, assignment_id: assignment.id, status: 'DRAFT' });
  const cutoff = w.ctx.automaticMessaging!.cutover_at!;
  const priority = () => resolvePriorityInboxPeers(w.ctx.db, w.accountId, w.ctx.clock.now(), cutoff);
  assert.deepEqual(priority(), [lead.platform_user_id]);
  assert.deepEqual(resolvePriorityInboxPeers(w.ctx.db, w.accountId, w.ctx.clock.now()), [], 'default manual mode does not grant outreach priority');
  w.ctx.db.table('outreach').update(outreach.id, { engine: 'human' });
  assert.deepEqual(priority(), []);
  w.ctx.db.table('outreach').update(outreach.id, { engine: 'rules', created_at: cutoff });
  assert.deepEqual(priority(), []);
  w.ctx.db.table('outreach').update(outreach.id, { created_at: w.ctx.clock.iso() });
  w.ctx.db.table('xhs_accounts').update(w.accountId, { outreach_approval_policy: 'DISABLED' });
  assert.deepEqual(priority(), []);
  w.ctx.db.table('xhs_accounts').update(w.accountId, { outreach_approval_policy: 'REVIEW_REQUIRED' });
  w.ctx.db.table('lead_assignments').update(assignment.id, { active: false });
  assert.deepEqual(priority(), []);
});
