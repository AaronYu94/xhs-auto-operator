import assert from 'node:assert/strict';
import { it } from 'node:test';
import { hasSalesAuthorization, syncLegacyDutyWorker } from '../../../src/operator/account-duties.ts';
import { createWorker, updateWorker } from '../../../src/operator/workers.ts';
import { registerSalesRoutes } from '../../../src/server/api/sales.ts';
import { Router, type RequestContext } from '../../../src/server/http.ts';
import type { ServerOptions, ServerRuntime } from '../../../src/server/runtime.ts';
import { DM_SEND_UNKNOWN_MARK } from '../../../src/providers/xhs/dm-send.ts';
import { pollInbox, processInboundMessage } from '../../../src/skills/sales/conversation/index.ts';
import { getActiveAssignment } from '../../../src/skills/acquisition/account-assignment/index.ts';
import { automaticMessageEligibility, dispatchAutomaticMessages } from '../../../src/skills/sales/automatic-messages.ts';
import { prepareWorkerDiscoveryFollowup, startFollowup } from '../../../src/skills/sales/start-followup.ts';
import { createWorld, seedSignalLead } from '../outreach/helpers.ts';

const WANG = 'xhs-hz-sales-wang';

function setup() {
  const w = createWorld({ send_messages: true, receive_messages: true });
  w.ctx.automaticMessaging = { enabled: true, cutover_at: '2026-09-12T01:59:59.000Z' };
  return { ...w, accountId: w.account(WANG) };
}

it('uses active Worker sales grants and never revives legacy account metadata after grant revocation', () => {
  const { ctx, accountId, dealerId } = setup();
  try {
    assert.equal(hasSalesAuthorization(ctx, accountId), false);
    ctx.db.table('xhs_accounts').update(accountId, { duties: ['sales'] });
    assert.equal(hasSalesAuthorization(ctx, accountId), true);
    syncLegacyDutyWorker(ctx, accountId, ['sales']);
    assert.equal(hasSalesAuthorization(ctx, accountId), false, 'paused migration Worker is not an active authorization');
    const worker = createWorker(ctx, dealerId, { name: '销售', status: 'active', duties: ['sales'], account_ids: [accountId] }, 'operator:test');
    assert.equal(hasSalesAuthorization(ctx, accountId), true);
    updateWorker(ctx, worker.id, { status: 'paused' }, 'operator:test');
    assert.equal(hasSalesAuthorization(ctx, accountId), false);
    updateWorker(ctx, worker.id, { status: 'active', account_ids: [] }, 'operator:test');
    assert.equal(hasSalesAuthorization(ctx, accountId), false);
    ctx.db.table('worker_account_grants').delete(`wgr_legacy_${accountId}`);
    assert.equal(hasSalesAuthorization(ctx, accountId), false);

    const other = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId }).find(a => a.id !== accountId)!;
    ctx.db.table('xhs_accounts').update(other.id, { duties: ['sales'] });
    updateWorker(ctx, worker.id, { account_ids: [other.id] }, 'operator:test');
    updateWorker(ctx, worker.id, { account_ids: [] }, 'operator:test');
    assert.equal(hasSalesAuthorization(ctx, other.id), false, 'historical grant audit blocks unconfigured fallback');
  } finally { ctx.db.close(); }
});

it('prepares one same-dealer first touch on concurrent start, leaving delivery to the guarded loop', async () => {
  const w = setup();
  const { ctx, accountId, dealerId } = w;
  try {
    createWorker(ctx, dealerId, { name: '销售', status: 'active', duties: ['sales'], account_ids: [accountId] }, 'operator:test');
    const lead = seedSignalLead(w, { user: 'fresh-explicit-start', stage: 'QUALIFIED' });
    const first = await Promise.all([startFollowup(ctx, lead.id, 'operator:test'), startFollowup(ctx, lead.id, 'operator:test')]);
    assert.ok(first.every(result => result.has_thread));
    assert.deepEqual(first.map(result => result.status).sort(), ['existing', 'started']);
    assert.equal(getActiveAssignment(ctx, lead.id)?.account_id, accountId);
    assert.equal(ctx.db.table('outreach').count({ lead_id: lead.id }), 1);
    assert.equal(w.sim.sentMessages().length, 0);
    assert.equal((await startFollowup(ctx, lead.id, 'operator:test')).status, 'existing');
    await dispatchAutomaticMessages(ctx, accountId);
    assert.equal(w.sim.sentMessages().length, 1);
    assert.equal((await startFollowup(ctx, lead.id, 'operator:test')).status, 'existing');
    assert.equal(w.sim.sentMessages().length, 1);
  } finally { ctx.db.close(); }
});

it('reports history, DNC, disabled policy, no sales grants and unknown receipt without sending', async () => {
  const w = setup();
  const { ctx, accountId, dealerId } = w;
  try {
    const lead = seedSignalLead(w, { user: 'followup-blocked', stage: 'QUALIFIED' });
    assert.equal((await startFollowup(ctx, lead.id, 'operator:test')).status, 'blocked');
    assert.equal(getActiveAssignment(ctx, lead.id), undefined);
    createWorker(ctx, dealerId, { name: '销售', status: 'active', duties: ['sales'], account_ids: [accountId] }, 'operator:test');
    const cutoff = ctx.automaticMessaging!.cutover_at!;
    ctx.db.table('lead_signals').update(lead.primary_signal_id!, { signal_at: cutoff });
    assert.match((await startFollowup(ctx, lead.id, 'operator:test')).reason!, /历史线索/);
    assert.equal(getActiveAssignment(ctx, lead.id), undefined);
    ctx.db.table('lead_signals').update(lead.primary_signal_id!, { signal_at: ctx.clock.iso() });
    ctx.db.table('leads').update(lead.id, { suppressed: true });
    assert.match((await startFollowup(ctx, lead.id, 'operator:test')).reason!, /勿扰/);
    ctx.db.table('leads').update(lead.id, { suppressed: false });
    ctx.db.table('xhs_accounts').update(accountId, { outreach_approval_policy: 'DISABLED' });
    assert.match((await startFollowup(ctx, lead.id, 'operator:test')).reason!, /关闭私信/);
    ctx.db.table('xhs_accounts').update(accountId, { outreach_approval_policy: 'REVIEW_REQUIRED' });
    assert.equal((await startFollowup(ctx, lead.id, 'operator:test')).status, 'started');
    const firstTouch = ctx.db.table('outreach').findOne({ lead_id: lead.id })!;
    ctx.db.table('outreach').update(firstTouch.id, { blocked_reason: DM_SEND_UNKNOWN_MARK });
    assert.match((await startFollowup(ctx, lead.id, 'operator:test')).reason!, /待核实/);
    assert.equal(automaticMessageEligibility(ctx, { kind: 'outreach', id: firstTouch.id }).status, 'handed_off');
    assert.equal(ctx.db.table('outreach').count({ lead_id: lead.id }), 1);
    assert.deepEqual(w.sim.sentMessages(), []);
  } finally { ctx.db.close(); }
});

it('hands off only new post-cutover run evidence to the authorized sales account', async () => {
  const w = setup();
  const { ctx, accountId, dealerId } = w;
  try {
    createWorker(ctx, dealerId, { name: '销售', status: 'active', duties: ['sales'], account_ids: [accountId] }, 'operator:test');
    const now = ctx.clock.iso();
    const run = ctx.db.table('workflow_runs').insert({
      id: 'run_worker_discovery', dealer_id: dealerId, goal_id: null, workflow: 'lead_discovery', trigger: 'manual',
      status: 'RUNNING', input: {}, output: {}, error: null, resumed_from_run_id: null, started_at: now, finished_at: null,
    });
    const query = ctx.db.table('search_queries').insert({
      id: 'query_worker_discovery', dealer_id: dealerId, goal_id: null, text: '宝马 i3 现车', query_class: 'direct_model',
      brand: 'BMW', model: 'i3', location: null, priority: 1, status: 'active', parent_query_id: null,
      generation_reason: '测试搜索', created_at: now, updated_at: now,
    });
    const search = ctx.db.table('search_runs').insert({
      id: 'search_worker_discovery', query_id: query.id, dealer_id: dealerId, workflow_run_id: run.id, provider: 'simulation',
      data_mode: 'simulation', status: 'SUCCEEDED', posts_discovered: 1, posts_new: 1, comments_scanned: 3,
      users_evaluated: 3, candidates: 3, qualified: 3, high_intent: 3, error: null, started_at: now, finished_at: now,
    });
    const fresh = seedSignalLead(w, { user: 'worker-fresh', stage: 'QUALIFIED' });
    const old = seedSignalLead(w, { user: 'worker-old', stage: 'QUALIFIED' });
    const repeated = seedSignalLead(w, { user: 'worker-repeated', stage: 'QUALIFIED' });
    const unrelated = seedSignalLead(w, { user: 'worker-unrelated', stage: 'QUALIFIED' });
    for (const lead of [fresh, old, repeated]) {
      const signalId = lead.primary_signal_id!;
      ctx.db.table('lead_signals').update(signalId, { search_run_id: search.id, ...(lead === old ? { signal_at: ctx.automaticMessaging!.cutover_at! } : {}) });
      ctx.db.table('workflow_signal_hits').insert({ id: `${run.id}:${signalId}`, workflow_run_id: run.id, signal_id: signalId, dealer_id: dealerId, is_new: lead === repeated ? 0 : 1, observed_at: now });
    }
    assert.deepEqual(await prepareWorkerDiscoveryFollowup(ctx, dealerId, run.id), { started: 1, blocked: 0, existing: 0 });
    assert.deepEqual(await prepareWorkerDiscoveryFollowup(ctx, dealerId, run.id), { started: 0, blocked: 0, existing: 1 });
    assert.equal(getActiveAssignment(ctx, fresh.id)?.account_id, accountId);
    for (const lead of [old, repeated, unrelated]) assert.equal(getActiveAssignment(ctx, lead.id), undefined);
    assert.equal(ctx.db.table('outreach').count(), 1);
    assert.equal(w.sim.sentMessages().length, 0);
  } finally { ctx.db.close(); }
});

it('reports the persisted owner when first-touch preparation is blocked after assignment', async () => {
  const w = setup();
  const { ctx, accountId, dealerId } = w;
  try {
    createWorker(ctx, dealerId, { name: '销售', status: 'active', duties: ['sales'], account_ids: [accountId] }, 'operator:test');
    const owner = ctx.db.table('xhs_accounts').update(accountId, { outreach_approval_policy: 'DISABLED' });
    const lead = seedSignalLead(w, { user: 'blocked-after-assignment', stage: 'QUALIFIED' });
    const router = new Router();
    registerSalesRoutes(router, { ctx } as unknown as ServerRuntime, {} as ServerOptions);
    const route = router.match('POST', `/api/leads/${lead.id}/start-followup`);
    assert.equal(route.kind, 'found');
    const response = await route.route.handler({ params: route.params, actor: 'operator:test' } as RequestContext);
    assert.deepEqual(response.json, {
      status: 'blocked', reason: '负责账号已关闭私信发送', conversation_url: null, account_name: owner.nickname,
    });
    assert.equal(getActiveAssignment(ctx, lead.id)?.account_id, accountId);
    assert.equal(ctx.db.table('outreach').count({ lead_id: lead.id }), 0);
  } finally { ctx.db.close(); }
});

it('revalidates a blocked first touch and prepares again after a confirmed non-send', async () => {
  const w = setup();
  const { ctx, accountId, dealerId } = w;
  try {
    createWorker(ctx, dealerId, { name: '销售', status: 'active', duties: ['sales'], account_ids: [accountId] }, 'operator:test');
    const lead = seedSignalLead(w, { user: 'recover-first-touch', stage: 'QUALIFIED' });
    ctx.db.table('leads').update(lead.id, { evidence: [{ code: 'not_interested', label: '拒绝跟进', quote: '不用' }] });
    assert.equal((await startFollowup(ctx, lead.id, 'operator:test')).status, 'blocked');
    assert.equal((await startFollowup(ctx, lead.id, 'operator:test')).status, 'blocked');
    assert.equal(ctx.db.table('outreach').count({ lead_id: lead.id }), 1);
    ctx.db.table('leads').update(lead.id, { evidence: [] });
    assert.equal((await startFollowup(ctx, lead.id, 'operator:test')).status, 'started');
    const pending = ctx.db.table('outreach').findOne({ lead_id: lead.id, status: 'READY_FOR_REVIEW' })!;
    ctx.db.table('outreach').update(pending.id, { status: 'FAILED', blocked_reason: '平台已拒绝提交' });
    const retry = await Promise.all([startFollowup(ctx, lead.id, 'operator:test'), startFollowup(ctx, lead.id, 'operator:test')]);
    assert.deepEqual(retry.map(result => result.status).sort(), ['existing', 'started']);
    assert.equal(ctx.db.table('outreach').count({ lead_id: lead.id }), 3);
    assert.equal(ctx.db.table('outreach').count({ lead_id: lead.id, status: 'READY_FOR_REVIEW' }), 1);
  } finally { ctx.db.close(); }
});

it('requires explicit sales authorization to read the private inbox even in manual mode', async () => {
  const w = setup();
  const { ctx, accountId, dealerId } = w;
  try {
    ctx.automaticMessaging!.enabled = false;
    let reads = 0;
    ctx.xhs.listInboundMessages = async () => { reads++; return { ok: true, data: [] }; };
    assert.equal((await pollInbox(ctx, accountId)).status, 'UNAVAILABLE');
    assert.equal(reads, 0);
    const manual = await processInboundMessage(ctx, {
      account_id: accountId, source: 'manual', platform_user_id: 'manual-existing', content: '宝马i3价格多少？',
    });
    assert.ok(manual.conversation.id);
    createWorker(ctx, dealerId, { name: '销售', status: 'active', duties: ['sales'], account_ids: [accountId] }, 'operator:test');
    assert.equal((await pollInbox(ctx, accountId)).status, 'AVAILABLE');
    assert.equal(reads, 1);
  } finally { ctx.db.close(); }
});
