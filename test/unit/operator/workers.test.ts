import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext } from '../../helpers/context.ts';
import { loadDealerFixture, seedLead, seedAssignment, seedPublishedPost } from '../../helpers/fixtures.ts';
import { createWorker, updateWorker, forkWorker, getWorker, listWorkerTasks, createWorkerTask, waitForWorkerTasks, retryWorkerTask, retryRecoverableWorkerTasks, recoverWorkerTasks, scopedWorkerProvider, assertWorkerTask } from '../../../src/operator/workers.ts';
import { setAccountDuties, hasAccountDuty } from '../../../src/operator/account-duties.ts';
import { buildReport } from '../../../src/providers/xhs/unavailable.ts';
import { profileFromMyProfile } from '../../../src/providers/xhs/mcp-provider.ts';
import type { XhsAuthApi, XhsLoginStatus } from '../../../src/providers/xhs/types.ts';
import { generateQueries } from '../../../src/skills/acquisition/automotive-query-generation/index.ts';
import { DEFAULT_MAX_QUERIES, runDiscovery } from '../../../src/skills/acquisition/lead-discovery/index.ts';
import type { DiscoveryResult } from '../../../src/skills/acquisition/lead-discovery/index.ts';
import { SimulationXhsProvider } from '../../../src/providers/xhs/simulation.ts';
import { MIGRATIONS } from '../../../src/db/schema.ts';
import { createWorld, seedSignalLead } from '../outreach/helpers.ts';

function setup() {
  const ctx = createTestContext(); loadDealerFixture(ctx);
  const accounts = ctx.db.table('xhs_accounts').findMany();
  const account = accounts[0]!;
  const same = accounts.find(a => a.dealer_id === account.dealer_id && a.id !== account.id)!;
  const other = accounts.find(a => a.dealer_id !== account.dealer_id)!;
  const worker = createWorker(ctx, account.dealer_id, { name: '研究助手', instructions: '保留引用', duties: ['discovery', 'content', 'sales'], account_ids: [account.id], status: 'active' }, 'operator');
  return { ctx, account, same, other, worker };
}

describe('independent Workers', () => {
  it('shares resources, forks only configuration into paused independent history', async () => {
    const { ctx, account, worker } = setup();
    const task = createWorkerTask(ctx, worker.id, { action: 'research', account_id: account.id, request_key: 'first' }, 'operator');
    await waitForWorkerTasks(ctx);
    assert.equal(ctx.db.table('worker_tasks').require(task.id).status, 'SUCCEEDED');
    const beforeAccount = ctx.db.table('xhs_accounts').require(account.id);
    const copy = forkWorker(ctx, worker.id, { name: '副本', status: 'active' }, 'operator');
    assert.equal(copy.status, 'paused'); assert.equal(copy.forked_from_id, worker.id);
    assert.deepEqual(copy.account_ids, [account.id]); assert.deepEqual(copy.duties, worker.duties);
    assert.deepEqual(listWorkerTasks(ctx, copy.id), []);
    assert.deepEqual(ctx.db.table('xhs_accounts').require(account.id), beforeAccount);
    updateWorker(ctx, copy.id, { instructions: '独立说明', account_ids: [] }, 'operator');
    assert.deepEqual(getWorker(ctx, worker.id).account_ids, [account.id]);
    assert.equal(getWorker(ctx, worker.id).instructions, '保留引用');
    ctx.db.close();
  });
  it('denies cross-dealer grants, cross-account targets and active assignment mismatches', () => {
    const { ctx, account, same, other, worker } = setup();
    assert.throws(() => updateWorker(ctx, worker.id, { account_ids: [other.id] }, 'operator'), /本门店/);
    const lead = seedLead(ctx, { dealer_id: other.dealer_id, platform_user_id: 'other' });
    assert.throws(() => assertWorkerTask(ctx, { worker_id: worker.id, action: 'qualification', account_id: account.id, target_id: lead.id }), /本门店/);
    const local = seedLead(ctx, { dealer_id: account.dealer_id, platform_user_id: 'local' });
    seedAssignment(ctx, { lead_id: local.id, account_id: same.id });
    assert.throws(() => assertWorkerTask(ctx, { worker_id: worker.id, action: 'qualification', account_id: account.id, target_id: local.id }), /负责/);
    const post = seedPublishedPost(ctx, { dealer_id: same.dealer_id, account_id: same.id });
    ctx.db.table('posts').update(post.id, { status: 'PLANNED' });
    assert.throws(() => assertWorkerTask(ctx, { worker_id: worker.id, action: 'draft', account_id: account.id, target_id: post.id }), /所选账号/);
    ctx.db.close();
  });
  it('deduplicates task keys and requires explicit retry after a queue authorization failure', async () => {
    const { ctx, account, worker } = setup();
    const body = { action: 'research', account_id: account.id, request_key: 'same' };
    const task = createWorkerTask(ctx, worker.id, body, 'operator');
    assert.equal(createWorkerTask(ctx, worker.id, body, 'operator').id, task.id);
    assert.throws(() => createWorkerTask(ctx, worker.id, { ...body, action: 'voice' }, 'operator'), /request_key/);
    updateWorker(ctx, worker.id, { status: 'paused' }, 'operator');
    await waitForWorkerTasks(ctx);
    assert.equal(ctx.db.table('worker_tasks').require(task.id).status, 'FAILED');
    updateWorker(ctx, worker.id, { status: 'active' }, 'operator');
    retryWorkerTask(ctx, task.id, 'retry-person');
    assert.throws(() => retryWorkerTask(ctx, task.id, 'retry-person'), /失败/);
    await waitForWorkerTasks(ctx);
    const done = ctx.db.table('worker_tasks').require(task.id);
    assert.equal(done.status, 'SUCCEEDED'); assert.ok(done.workflow_run_id);
    assert.equal(ctx.db.table('workflow_runs').require(done.workflow_run_id!).input.task_id, done.id);
    assert.equal(ctx.db.table('outreach').count(), 0); assert.equal(ctx.db.table('posts').count(), 0);
    ctx.db.close();
  });
  it('routes reads only to selected granted account, blocks all writes and rechecks after await', async () => {
    const { ctx, account, same, worker } = setup();
    const task = createWorkerTask(ctx, worker.id, { action: 'research', account_id: account.id, request_key: 'read' }, 'operator');
    updateWorker(ctx, worker.id, { status: 'paused' }, 'operator'); await waitForWorkerTasks(ctx);
    updateWorker(ctx, worker.id, { status: 'active' }, 'operator');
    let selected: string | null | undefined;
    ctx.xhs.searchNotes = async (_q, _opts, id) => { selected = id; return { ok: true, data: [] }; };
    const scoped = scopedWorkerProvider(ctx, task);
    await scoped.searchNotes('query'); assert.equal(selected, account.id);
    await assert.rejects(scoped.searchNotes('query', {}, same.id), /明确选择/);
    await assert.rejects(scoped.sendMessage(account.id, 'customer', 'x'), /不允许/);
    await assert.rejects(scoped.publishNote(account.id, { title: 't', body: 'b', tags: [] }), /不允许/);
    await assert.rejects(scoped.listNotifications!(account.id), /不允许/);
    ctx.xhs.searchNotes = async () => { updateWorker(ctx, worker.id, { account_ids: [] }, 'operator'); return { ok: true, data: [] }; };
    await assert.rejects(scoped.searchNotes('query'), /未授权/);
    ctx.db.close();
  });
  it('serializes execution and stops persistence when a grant is revoked during a read', async () => {
    const { ctx, account, worker } = setup();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let calls = 0;
    ctx.xhs.capabilities = async id => {
      calls++;
      await gate;
      return buildReport('test', 'none', id ?? null, ctx.clock, {});
    };
    const first = createWorkerTask(ctx, worker.id, { action: 'research', account_id: account.id, request_key: 'one' }, 'operator');
    const second = createWorkerTask(ctx, worker.id, { action: 'research', account_id: account.id, request_key: 'two' }, 'operator');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls, 1);
    assert.equal(ctx.db.table('worker_tasks').require(first.id).status, 'RUNNING');
    assert.equal(ctx.db.table('worker_tasks').require(second.id).status, 'QUEUED');
    updateWorker(ctx, worker.id, { account_ids: [] }, 'operator');
    release(); await waitForWorkerTasks(ctx);
    assert.equal(ctx.db.table('worker_tasks').require(first.id).status, 'FAILED');
    assert.equal(ctx.db.table('worker_tasks').require(second.id).status, 'FAILED');
    assert.equal(ctx.db.table('research_briefs').count(), 0);
    ctx.db.close();
  });
  it('worker discovery uses its chosen shared account regardless of legacy duties', async () => {
    const { ctx, account, same, worker } = setup();
    ctx.db.table('xhs_accounts').update(account.id, { duties: [] });
    ctx.db.table('xhs_accounts').update(same.id, { duties: ['discovery'] });
    generateQueries(ctx, { dealer_id: account.dealer_id, goal: { type: 'lead_generation', models: ['i3'] } });
    const readIds: (string | null | undefined)[] = [];
    ctx.xhs.capabilities = async id => buildReport('test', 'none', id ?? null, ctx.clock, { search_public_content: { status: 'AVAILABLE', reason: '' } });
    ctx.xhs.searchNotes = async (_q, _opts, id) => { readIds.push(id); return { ok: true, data: [] }; };
    const task = createWorkerTask(ctx, worker.id, { action: 'discovery', account_id: account.id, request_key: 'discovery' }, 'operator');
    await waitForWorkerTasks(ctx);
    assert.equal(ctx.db.table('worker_tasks').require(task.id).status, 'SUCCEEDED');
    assert.ok(readIds.length > 0); assert.ok(readIds.every(id => id === account.id));
    ctx.db.close();
  });
  it('live scoped discovery never probes another active fleet account endpoint', async () => {
    const { ctx, account, same, worker } = setup();
    assert.equal(account.status, 'active'); assert.equal(same.status, 'active');
    ctx.db.table('xhs_accounts').update(account.id, { duties: [], mcp_endpoint_url: 'http://127.0.0.1:19001/mcp' });
    ctx.db.table('xhs_accounts').update(same.id, { duties: ['discovery'], mcp_endpoint_url: 'http://127.0.0.1:19002/mcp' });
    // Both resources are granted, but this particular task must only use the selected one.
    updateWorker(ctx, worker.id, { account_ids: [account.id, same.id] }, 'operator');
    Object.defineProperty(ctx.xhs, 'mode', { value: 'live' });
    const probes: string[] = [];
    const reads: (string | null | undefined)[] = [];
    ctx.xhs.endpointInfo = id => { probes.push(id); return { source: 'db', url: ctx.db.table('xhs_accounts').require(id).mcp_endpoint_url! }; };
    ctx.xhs.capabilities = async id => { reads.push(id); return buildReport('test-live', 'live', id ?? null, ctx.clock, { search_public_content: { status: 'AVAILABLE', reason: '' } }); };
    ctx.xhs.searchNotes = async (_query, _opts, id) => { reads.push(id); return { ok: true, data: [] }; };
    generateQueries(ctx, { dealer_id: account.dealer_id, goal: { type: 'lead_generation', models: ['i3'] } });
    const task = createWorkerTask(ctx, worker.id, { action: 'discovery', account_id: account.id, request_key: 'live-selected-only' }, 'operator');
    await waitForWorkerTasks(ctx);
    assert.equal(ctx.db.table('worker_tasks').require(task.id).status, 'SUCCEEDED');
    assert.ok(probes.length > 0); assert.ok(probes.every(id => id === account.id));
    assert.ok(reads.length > 1); assert.ok(reads.every(id => id === account.id));
    ctx.db.close();
  });
  it('refuses live reads without an explicit account endpoint even if a global session exists', async () => {
    const { ctx, account, worker } = setup();
    const task = createWorkerTask(ctx, worker.id, { action: 'research', account_id: account.id, request_key: 'endpoint' }, 'operator');
    updateWorker(ctx, worker.id, { status: 'paused' }, 'operator'); await waitForWorkerTasks(ctx);
    updateWorker(ctx, worker.id, { status: 'active' }, 'operator');
    Object.defineProperty(ctx.xhs, 'mode', { value: 'live' });
    ctx.xhs.endpointInfo = () => ({ source: 'none', url: null });
    let called = false;
    ctx.xhs.searchNotes = async () => { called = true; return { ok: true, data: [] }; };
    await assert.rejects(scopedWorkerProvider(ctx, task).searchNotes('query'), /独立连接/);
    assert.equal(called, false);
    ctx.db.close();
  });
  it('preserves configured nonworker account routing and research fallback without duty permissions', async () => {
    const { ctx, account, same } = setup();
    generateQueries(ctx, { dealer_id: account.dealer_id, goal: { type: 'lead_generation', models: ['i3'] } });
    ctx.db.table('xhs_accounts').update(account.id, { duties: [], mcp_endpoint_url: 'http://127.0.0.1:19001/mcp' });
    ctx.db.table('xhs_accounts').update(same.id, { duties: ['discovery'], mcp_endpoint_url: 'http://127.0.0.1:19002/mcp' });
    ctx.xhs.endpointInfo = id => ({ source: ctx.db.table('xhs_accounts').require(id).mcp_endpoint_url ? 'db' : 'none', url: ctx.db.table('xhs_accounts').require(id).mcp_endpoint_url ?? null });
    const ids: (string | null | undefined)[] = [];
    ctx.xhs.capabilities = async id => { ids.push(id); return buildReport('test', 'none', id ?? null, ctx.clock, { search_public_content: { status: 'AVAILABLE', reason: 'test-ready' } }); };
    ctx.xhs.searchNotes = async () => ({ ok: true, data: [] });
    const assertRouting = async (expected: string | null) => {
      ids.length = 0;
      const result = await runDiscovery(ctx, { dealer_id: account.dealer_id });
      assert.equal(result.blocked, null);
      assert.ok(result.runs.length > 0);
      assert.ok(result.runs.every(run => run.status === 'SUCCEEDED'));
      assert.ok(ids.length > 0);
      assert.ok(ids.every(id => id === expected));
    };
    await assertRouting(same.id);
    ctx.db.table('xhs_accounts').update(same.id, { mcp_endpoint_url: null });
    await assertRouting(account.id);
    ctx.db.table('xhs_accounts').update(account.id, { mcp_endpoint_url: null });
    await assertRouting(null);
    ctx.db.close();
  });
  it('blocked discovery keeps original details, fails its workflow, and can be retried after configuration', async () => {
    const { ctx, account, worker } = setup();
    const task = createWorkerTask(ctx, worker.id, { action: 'discovery', account_id: account.id, request_key: 'blocked' }, 'operator');
    await waitForWorkerTasks(ctx);
    const failed = ctx.db.table('worker_tasks').require(task.id);
    assert.equal(failed.status, 'FAILED'); assert.match(failed.error!, /搜索词.*手动重试/);
    const details = failed.output.result_details as { result: { blocked: { reason: string } } };
    assert.match(details.result.blocked.reason, /搜索词/);
    assert.equal(ctx.db.table('workflow_runs').require(failed.workflow_run_id!).status, 'FAILED');
    assert.ok(ctx.db.table('workflow_steps').findOne({ run_id: failed.workflow_run_id! })!.output.progress);
    generateQueries(ctx, { dealer_id: account.dealer_id, goal: { type: 'lead_generation', models: ['i3'] } });
    ctx.xhs.capabilities = async id => buildReport('test', 'none', id ?? null, ctx.clock, { search_public_content: { status: 'AVAILABLE', reason: '' } });
    ctx.xhs.searchNotes = async () => ({ ok: true, data: [] });
    retryWorkerTask(ctx, task.id, 'operator'); await waitForWorkerTasks(ctx);
    assert.equal(ctx.db.table('worker_tasks').require(task.id).status, 'SUCCEEDED');
    ctx.db.close();
  });
  it('finishes a bounded batch and retries only the incomplete original query after a transient failure', async () => {
    const { ctx, account, worker } = setup();
    const queries = generateQueries(ctx, { dealer_id: account.dealer_id, goal: { type: 'lead_generation', models: ['i3'] } });
    assert.ok(queries.length > DEFAULT_MAX_QUERIES);
    ctx.xhs.capabilities = async id => buildReport('test', 'none', id ?? null, ctx.clock, { search_public_content: { status: 'AVAILABLE', reason: '' } });
    const searches: string[] = [];
    let failedText: string | undefined;
    let available = false;
    ctx.xhs.searchNotes = async (query, _options, id) => {
      assert.equal(id, account.id);
      searches.push(query);
      if (searches.length === 2) failedText = query;
      if (!available && failedText === query) return { ok: false, status: 'UNAVAILABLE', reason: 'temporary timeout', retryable: true };
      return { ok: true, data: [] };
    };

    const task = createWorkerTask(ctx, worker.id, { action: 'discovery', account_id: account.id, request_key: 'retry-batch' }, 'operator');
    await waitForWorkerTasks(ctx);
    const partial = ctx.db.table('worker_tasks').require(task.id);
    assert.equal(partial.status, 'QUEUED');
    const partialResult = (partial.output.result_details as { result: DiscoveryResult }).result;
    assert.deepEqual(partialResult.batch, { status: 'partial', selected_queries: DEFAULT_MAX_QUERIES, attempted_queries: DEFAULT_MAX_QUERIES, completed_queries: DEFAULT_MAX_QUERIES - 1, retryable: true });
    assert.equal(searches.length, DEFAULT_MAX_QUERIES + 1);
    const pending = partialResult.runs.find(run => run.status === 'FAILED')!;
    ctx.db.table('search_queries').update(pending.query_id, { text: 'Updated query text' });
    const finishedIds = partialResult.runs.filter(run => run.status === 'SUCCEEDED').map(run => run.id);

    available = true;
    searches.length = 0;
    assert.equal(retryRecoverableWorkerTasks(ctx, true), 1);
    await waitForWorkerTasks(ctx);
    const done = ctx.db.table('worker_tasks').require(task.id);
    assert.equal(done.status, 'SUCCEEDED');
    assert.equal(done.workflow_run_id, partial.workflow_run_id);
    assert.deepEqual(searches, [failedText]);
    const finished = (done.output.outputs as { execute: { result: DiscoveryResult } }).execute.result;
    assert.equal(finished.batch.status, 'exhausted');
    assert.equal(finished.batch.completed_queries, DEFAULT_MAX_QUERIES);
    assert.deepEqual(finished.runs.filter(run => run.query_id !== pending.query_id).map(run => run.id), finishedIds);
    ctx.db.close();
  });
  it('recovers an interrupted discovery run with its pending note and completed query evidence', async () => {
    const { ctx, account, worker } = setup();
    const provider = SimulationXhsProvider.fromFile(ctx.clock);
    ctx.xhs = provider;
    const fixture = await provider.searchNotes('宝马 i3');
    assert.ok(fixture.ok && fixture.data.length);
    const ref = fixture.data[0]!;
    const note = await provider.getNote({ platform_post_id: ref.platform_post_id, xsec_token: ref.xsec_token ?? null });
    assert.ok(note.ok);
    const queries = generateQueries(ctx, { dealer_id: account.dealer_id, goal: { type: 'lead_generation', models: ['i3'] } });
    for (const query of queries.slice(2)) ctx.db.table('search_queries').update(query.id, { status: 'paused' });
    let calls = 0;
    provider.searchNotes = async () => ++calls === 1 ? { ok: true, data: [] } : { ok: false, status: 'REQUIRES_AUTH', reason: 'login required' };
    const task = createWorkerTask(ctx, worker.id, { action: 'discovery', account_id: account.id, request_key: 'recover-batch' }, 'operator');
    await waitForWorkerTasks(ctx);
    const failed = ctx.db.table('worker_tasks').require(task.id);
    const runId = failed.workflow_run_id!;
    const failedRun = ctx.db.table('search_runs').findOne({ workflow_run_id: runId, status: 'UNAVAILABLE' })!;
    ctx.db.table('worker_tasks').update(task.id, { status: 'RUNNING' });
    ctx.db.table('workflow_runs').update(runId, { status: 'RUNNING', finished_at: null });
    ctx.db.table('search_runs').update(failedRun.id, { status: 'RUNNING', finished_at: null });
    ctx.db.run('INSERT INTO discovery_pending_notes VALUES (?, ?, ?, ?, ?)', runId, failedRun.query_id, ref.platform_post_id, failedRun.id, JSON.stringify({ ...note.data, comments: [] }));
    calls = 0;
    provider.searchNotes = async () => { calls++; return { ok: false, status: 'UNAVAILABLE', reason: 'temporary timeout', retryable: true }; };
    assert.equal(recoverWorkerTasks(ctx), 1);
    await waitForWorkerTasks(ctx);
    assert.equal(ctx.db.table('worker_tasks').require(task.id).status, 'QUEUED');
    assert.equal(calls, 2);
    assert.ok(ctx.db.table('public_posts').findOne({ platform_post_id: ref.platform_post_id }));
    assert.equal(ctx.db.all('SELECT * FROM discovery_pending_notes').length, 0);
    provider.searchNotes = async () => { calls++; return { ok: true, data: [] }; };
    assert.equal(retryRecoverableWorkerTasks(ctx, true), 1);
    await waitForWorkerTasks(ctx);
    const recovered = ctx.db.table('worker_tasks').require(task.id);
    assert.equal(recovered.status, 'SUCCEEDED');
    assert.equal(recovered.workflow_run_id, runId);
    assert.equal(calls, 3);
    assert.equal(ctx.db.table('search_runs').require(failedRun.id).status, 'FAILED');
    ctx.db.close();
  });
  it('reuses saved note references and durable ingest evidence across read failures and crashes', async () => {
    const { ctx, account, worker } = setup();
    const provider = SimulationXhsProvider.fromFile(ctx.clock);
    ctx.xhs = provider;
    const fixture = await provider.searchNotes('宝马 i3');
    assert.ok(fixture.ok && fixture.data.length);
    const queries = generateQueries(ctx, { dealer_id: account.dealer_id, goal: { type: 'lead_generation', models: ['i3'] } });
    for (const query of queries.slice(1)) ctx.db.table('search_queries').update(query.id, { status: 'paused' });
    let searches = 0;
    provider.searchNotes = async () => { searches++; return searches === 1 ? fixture : { ok: true, data: [] }; };
    const read = provider.getNote.bind(provider);
    let reads = 0;
    let ready = false;
    provider.getNote = async (ref, id) => {
      reads++;
      return ready ? read(ref, id) : { ok: false, status: 'UNAVAILABLE', reason: 'temporary timeout', retryable: true };
    };
    const task = createWorkerTask(ctx, worker.id, { action: 'discovery', account_id: account.id, request_key: 'durable-note-results' }, 'operator');
    await waitForWorkerTasks(ctx);
    assert.equal(ctx.db.table('worker_tasks').require(task.id).status, 'QUEUED');
    assert.ok(reads > 0);
    ready = true;
    assert.equal(retryRecoverableWorkerTasks(ctx, true), 1);
    await waitForWorkerTasks(ctx);
    const done = ctx.db.table('worker_tasks').require(task.id);
    assert.equal(done.status, 'SUCCEEDED');
    assert.equal(searches, 1);
    const resultOf = (output: typeof done.output) => (output.outputs as { execute: { result: DiscoveryResult } }).execute.result;
    const expected = resultOf(done.output);
    assert.ok(expected.leads_touched.length > 0);
    assert.ok(expected.runs[0]!.comments_scanned > 0);

    const runId = done.workflow_run_id!;
    const executed = expected.runs[0]!;
    const step = ctx.db.table('workflow_steps').findOne({ run_id: runId })!;
    ctx.db.table('audit_events').delete(ctx.db.table('audit_events').findOne({ entity_id: executed.id, action: 'search_run.completed' })!.id);
    ctx.db.table('search_runs').update(executed.id, { status: 'RUNNING', finished_at: null });
    ctx.db.table('workflow_steps').update(step.id, { status: 'RUNNING', finished_at: null, output: {} });
    ctx.db.table('workflow_runs').update(runId, { status: 'RUNNING', finished_at: null, output: {} });
    ctx.db.table('worker_tasks').update(task.id, { status: 'RUNNING', output: {} });
    const readsBeforeRecovery = reads;
    assert.equal(recoverWorkerTasks(ctx), 1);
    await waitForWorkerTasks(ctx);
    const recovered = ctx.db.table('worker_tasks').require(task.id);
    assert.equal(recovered.status, 'SUCCEEDED');
    assert.equal(recovered.workflow_run_id, runId);
    assert.equal(searches, 1);
    assert.equal(reads, readsBeforeRecovery);
    const actual = resultOf(recovered.output);
    assert.deepEqual(actual.leads_touched, expected.leads_touched);
    for (const field of ['posts_discovered', 'posts_new', 'comments_scanned', 'users_evaluated', 'candidates', 'qualified'] as const) {
      assert.equal(actual.runs[0]![field], executed[field], field);
    }
    ctx.db.close();
  });
  for (const scenario of ['saved selection', 'legacy audit only', 'truncated audit'] as const) {
    it(`recovers pre-v32 successful search runs with incomplete comment reads (${scenario})`, async () => {
      const { ctx, account, worker } = setup();
      const provider = SimulationXhsProvider.fromFile(ctx.clock);
      ctx.xhs = provider;
      const fixture = await provider.searchNotes('宝马 i3');
      assert.ok(fixture.ok && fixture.data.length);
      const fixtureNote = await provider.getNote(fixture.data[0]!);
      assert.ok(fixtureNote.ok);
      const count = scenario === 'truncated audit' ? 6 : 1;
      const originalNotes = Array.from({ length: count + 1 }, (_, i) => ({
        ...fixtureNote.data, platform_post_id: `legacy-note-${i}`, xsec_token: `legacy-token-${i}`,
      }));
      const byId = new Map(originalNotes.map(note => [note.platform_post_id, note]));
      const queries = generateQueries(ctx, { dealer_id: account.dealer_id, goal: { type: 'lead_generation', models: ['i3'] } });
      for (const query of queries.slice(1)) ctx.db.table('search_queries').update(query.id, { status: 'paused' });
      let searches = 0;
      const commentReads: string[] = [];
      provider.searchNotes = async () => {
        searches++;
        return { ok: true, data: [...originalNotes, ...(searches > 1 ? [{ ...originalNotes[0]!, platform_post_id: 'new-result' }] : [])] };
      };
      provider.getNote = async ref => ({ ok: true, data: byId.get(ref.platform_post_id)! });
      provider.getComments = async ref => {
        commentReads.push(ref.platform_post_id);
        return { ok: true, data: [] };
      };
      const task = createWorkerTask(ctx, worker.id, { action: 'discovery', account_id: account.id, request_key: 'pre-v32' }, 'operator');
      await waitForWorkerTasks(ctx);
      const original = ctx.db.table('worker_tasks').require(task.id);
      assert.equal(original.status, 'SUCCEEDED');
      const priorRun = ctx.db.table('search_runs').findOne({ workflow_run_id: original.workflow_run_id! })!;
      const priorAudit = ctx.db.table('audit_events').findOne({ entity_id: priorRun.id, action: 'search_run.completed' })!;
      const { failed_note_ids: _ids, ...legacy } = priorAudit.details;
      const failedNotes = originalNotes.slice(0, Math.min(5, count));
      ctx.db.table('audit_events').update(priorAudit.id, { details: {
        ...legacy, notes_failed: count,
        failures: failedNotes.map(note => ({ platform_post_id: note.platform_post_id, stage: 'comments', status: 'UNAVAILABLE', reason: 'timeout' })),
      } });
      if (scenario !== 'saved selection') {
        ctx.db.run('DELETE FROM discovery_query_checkpoints WHERE workflow_run_id = ?', original.workflow_run_id!);
      }
      if (scenario === 'legacy audit only') {
        // This legacy note had an ingest decision but no reusable reference scoped to this workflow.
        const post = ctx.db.table('public_posts').findOne({ platform_post_id: failedNotes[0]!.platform_post_id })!;
        ctx.db.table('public_posts').update(post.id, { first_search_run_id: null });
      }
      const step = ctx.db.table('workflow_steps').findOne({ run_id: original.workflow_run_id! })!;
      ctx.db.table('workflow_steps').update(step.id, { status: 'FAILED' });
      ctx.db.table('workflow_runs').update(original.workflow_run_id!, { status: 'FAILED' });
      ctx.db.table('worker_tasks').update(task.id, { status: 'FAILED' });

      commentReads.length = 0;
      retryWorkerTask(ctx, task.id, 'operator');
      await waitForWorkerTasks(ctx);
      const retried = ctx.db.table('worker_tasks').require(task.id);
      assert.equal(retried.workflow_run_id, original.workflow_run_id);
      assert.deepEqual(commentReads.sort(), failedNotes.map(note => note.platform_post_id).sort());
      assert.equal(searches, scenario === 'legacy audit only' ? 2 : 1);
      if (scenario === 'truncated audit') {
        assert.equal(retried.status, 'FAILED');
        assert.match(retried.error!, /旧批次未保留完整.*新建任务/);
        const { result } = retried.output.result_details as { result: DiscoveryResult };
        assert.equal(result.batch.completed_queries, 0);
        assert.equal(result.batch.retryable, false);
        assert.equal(retryRecoverableWorkerTasks(ctx, true), 0);
      } else {
        assert.equal(retried.status, 'SUCCEEDED');
        const { result } = (retried.output.outputs as { execute: { result: DiscoveryResult } }).execute;
        assert.equal(result.batch.completed_queries, 1);
        assert.equal(result.batch.status, 'exhausted');
      }
      ctx.db.close();
    });
  }
  it('stops automatic follow-up and records cancellation if interrupted during its provider check', async () => {
    const world = createWorld({ send_messages: true, receive_messages: true });
    const { ctx, dealerId, sim } = world;
    ctx.automaticMessaging = { enabled: true, cutover_at: '2026-09-12T01:59:59.000Z' };
    const accountId = world.account('xhs-hz-sales-wang');
    const worker = createWorker(ctx, dealerId, { name: '找客户', duties: ['discovery', 'sales'], account_ids: [accountId], status: 'active' }, 'operator');
    const queries = generateQueries(ctx, { dealer_id: dealerId, goal: { type: 'lead_generation', models: ['i3'] } });
    for (const query of queries.slice(1)) ctx.db.table('search_queries').update(query.id, { status: 'paused' });
    const leads = ['cancel-handoff-a', 'cancel-handoff-b'].map(user => seedSignalLead(world, { user, stage: 'QUALIFIED' }));
    sim.searchNotes = async () => {
      const active = ctx.db.table('search_runs').findOne({ dealer_id: dealerId, status: 'RUNNING' })!;
      for (const lead of leads) {
        const signalId = lead.primary_signal_id!;
        ctx.db.table('lead_signals').update(signalId, { search_run_id: active.id });
        ctx.db.table('workflow_signal_hits').insert({ id: `${active.workflow_run_id}:${signalId}`, workflow_run_id: active.workflow_run_id!, signal_id: signalId, dealer_id: dealerId, is_new: 1, observed_at: ctx.clock.iso() });
      }
      return { ok: true, data: [] };
    };
    const check = sim.capabilities.bind(sim);
    let capabilities = 0;
    sim.capabilities = async account => {
      if (++capabilities === 2) {
        const run = ctx.db.table('workflow_runs').findOne({ status: 'RUNNING', workflow: 'worker_manual_task' })!;
        ctx.db.table('workflow_runs').update(run.id, { cancel_request: { actor: 'operator', reason: 'stop', requested_at: ctx.clock.iso() } });
      }
      return check(account);
    };
    const task = createWorkerTask(ctx, worker.id, { action: 'discovery', account_id: accountId, request_key: 'cancel-handoff' }, 'operator');
    await waitForWorkerTasks(ctx);
    const done = ctx.db.table('worker_tasks').require(task.id);
    assert.equal(capabilities, 2);
    assert.equal(ctx.db.table('workflow_runs').require(done.workflow_run_id!).status, 'CANCELLED');
    assert.equal((done.output.result_details as { result: DiscoveryResult }).result.batch.status, 'cancelled');
    assert.equal(ctx.db.table('outreach').count(), 0);
    assert.equal(ctx.db.table('lead_assignments').count(), 1);
    ctx.db.close();
  });
  it('learns voice from the selected account’s full profile when login status has no notes', async () => {
    const { ctx, account, same, worker } = setup();
    try {
      updateWorker(ctx, worker.id, { account_ids: [account.id, same.id] }, 'operator');
      const userBasicInfo = { nickname: account.nickname };
      const feeds = [1, 2, 3].map(n => ({
        id: `own-note-${n}`,
        xsecToken: `fixture-${n}`,
        noteCard: { displayTitle: `到店试驾记录 ${n}` },
      }));
      const login: XhsLoginStatus = {
        logged_in: true, username: account.nickname, platform_user_id: '111111111111111111111111', red_id: null,
        detail: 'Identity verified without notes', endpoint_label: 'fixture', profile: profileFromMyProfile({ userBasicInfo }),
      };
      const profileReads: string[] = [];
      const detailReads: (string | null | undefined)[] = [];
      let revokeDuringProfile = false;
      const auth: XhsAuthApi = {
        status: async () => ({ ok: true, data: login }),
        profile: async id => {
          profileReads.push(id);
          if (revokeDuringProfile) updateWorker(ctx, worker.id, { account_ids: [] }, 'operator');
          return { ok: true, data: { ...login, profile: profileFromMyProfile({ userBasicInfo, feeds }) } };
        },
        loginQrcode: async () => assert.fail('voice learning must not request a login'),
      };
      Object.defineProperty(ctx.xhs, 'auth', { value: auth });
      ctx.xhs.getNote = async (ref, id) => {
        detailReads.push(id);
        return { ok: true, data: {
          platform_post_id: ref.platform_post_id, xsec_token: ref.xsec_token ?? null,
          url: `https://www.xiaohongshu.com/explore/${ref.platform_post_id}`, title: '到店试驾记录',
          content: '今天分享试驾记录。我们先介绍了座椅和后备厢，再一起开了一段城市道路。欢迎留言交流用车体验。',
          author: { platform_user_id: login.platform_user_id!, nickname: account.nickname },
          ip_location: null, tags: [], like_count: 0, comment_count: 0, collect_count: 0,
          published_at: ctx.clock.iso(), raw: {},
        } };
      };

      const task = createWorkerTask(ctx, worker.id, { action: 'voice', account_id: account.id, request_key: 'voice-full-profile' }, 'operator');
      await waitForWorkerTasks(ctx);
      const done = ctx.db.table('worker_tasks').require(task.id);
      assert.equal(done.status, 'SUCCEEDED', done.error ?? 'voice task did not finish');
      const learned = ctx.db.table('account_voice_profiles').findOne({ account_id: account.id });
      assert.equal(learned?.sample_count, 3);
      assert.deepEqual(profileReads, [account.id]);
      assert.deepEqual(detailReads, [account.id, account.id, account.id]);

      const scoped = scopedWorkerProvider(ctx, task);
      await assert.rejects(scoped.auth!.profile!(same.id), /明确选择/);
      assert.deepEqual(profileReads, [account.id], 'a different granted account never reaches the provider');
      revokeDuringProfile = true;
      await assert.rejects(scoped.auth!.profile!(account.id), /未授权/);
      assert.deepEqual(profileReads, [account.id, account.id], 'a profile response cannot survive grant revocation');
    } finally {
      ctx.db.close();
    }
  });
  it('unavailable voice is failed and manually retryable with original result preserved', async () => {
    const { ctx, account, worker } = setup();
    const task = createWorkerTask(ctx, worker.id, { action: 'voice', account_id: account.id, request_key: 'voice-unavailable' }, 'operator');
    await waitForWorkerTasks(ctx);
    const failed = ctx.db.table('worker_tasks').require(task.id);
    assert.equal(failed.status, 'FAILED'); assert.match(failed.error!, /手动重试/);
    assert.equal((failed.output.result_details as { result: { status: string } }).result.status, 'UNAVAILABLE');
    assert.equal(retryWorkerTask(ctx, task.id, 'operator').status, 'QUEUED');
    await waitForWorkerTasks(ctx); assert.equal(ctx.db.table('worker_tasks').require(task.id).attempts, 2);
    ctx.db.close();
  });
  it('reports instructions provided but not delivered for deterministic research; tracks actual draft LLM calls', async () => {
    const { ctx, account, worker } = setup();
    const research = createWorkerTask(ctx, worker.id, { action: 'research', account_id: account.id, request_key: 'instructions-rules' }, 'operator');
    await waitForWorkerTasks(ctx);
    const result = ((ctx.db.table('worker_tasks').require(research.id).output.outputs as Record<string, Record<string, unknown>>).execute)!;
    assert.equal(result.instructions_provided, true); assert.equal(result.instructions_delivered, false); assert.equal(result.model_invoked, false); assert.equal('instructions_applied' in result, false);
    let prompt = '';
    ctx.llm = { name: 'test', status: () => ({ provider: 'test', status: 'AVAILABLE', model: 'test', reason: '' }), completeJson: async req => { prompt = req.prompt; return { ok: false, reason: 'test fallback' }; }, completeText: async () => ({ ok: false, reason: 'unused' }) };
    const post = seedPublishedPost(ctx, { dealer_id: account.dealer_id, account_id: account.id });
    ctx.db.table('posts').update(post.id, { status: 'PLANNED' });
    const draft = createWorkerTask(ctx, worker.id, { action: 'draft', account_id: account.id, target_id: post.id, instructions: '简洁表达', request_key: 'instructions-llm' }, 'operator');
    await waitForWorkerTasks(ctx);
    const done = ctx.db.table('worker_tasks').require(draft.id); assert.equal(done.status, 'SUCCEEDED');
    const drafted = (done.output.outputs as Record<string, Record<string, unknown>>).execute!;
    assert.equal(drafted.instructions_delivered, true); assert.deepEqual(drafted.provider_calls, { llm_calls: 1, decision_calls: 0 });
    assert.match(prompt, /保留引用/); assert.match(prompt, /简洁表达/);
    assert.equal(ctx.db.table('posts').require(post.id).engine, 'rules', 'delivery does not claim adoption or override deterministic fallback');
    ctx.db.close();
  });
  it('discovery passes instructions to its decision provider and records that delivery', async () => {
    const { ctx, account, worker } = setup();
    ctx.xhs = SimulationXhsProvider.fromFile(ctx.clock);
    generateQueries(ctx, { dealer_id: account.dealer_id, goal: { type: 'lead_generation', models: ['i3'] } });
    const instructions: string[] = [];
    ctx.decision = { name: 'test', status: () => ({ provider: 'test', status: 'AVAILABLE', model: 'test', reason: '' }), evaluate: async req => { instructions.push(...Object.values(req.questions).map(q => q.instructions)); return { ok: false, reason: 'test: no decision' }; } };
    const task = createWorkerTask(ctx, worker.id, { action: 'discovery', account_id: account.id, request_key: 'instructions-decision' }, 'operator');
    await waitForWorkerTasks(ctx);
    const done = ctx.db.table('worker_tasks').require(task.id); assert.equal(done.status, 'SUCCEEDED');
    const output = (done.output.outputs as Record<string, Record<string, unknown>>).execute!;
    assert.ok(instructions.length > 0); assert.ok(instructions.every(text => text.includes('保留引用') && text.includes('不得覆盖原判断标准')));
    assert.equal(output.instructions_delivered, true);
    assert.ok((output.provider_calls as { decision_calls: number }).decision_calls > 0);
    ctx.db.close();
  });
  it('recovery resumes safe interrupted tasks without duplicating queued execution', async () => {
    const { ctx, account, worker } = setup();
    const task = createWorkerTask(ctx, worker.id, { action: 'research', account_id: account.id, request_key: 'crashed' }, 'operator');
    assert.equal(recoverWorkerTasks(ctx), 1);
    await waitForWorkerTasks(ctx);
    assert.equal(ctx.db.table('worker_tasks').require(task.id).status, 'SUCCEEDED');
    assert.equal(ctx.db.table('workflow_runs').count(), 1);
    ctx.db.close();
  });
  it('automatic recovery respects exhausted attempts and never regenerates an interrupted draft', async () => {
    const {ctx,account,worker}=setup();
    const task=createWorkerTask(ctx,worker.id,{action:'research',account_id:account.id,request_key:'limited'},'op');
    await waitForWorkerTasks(ctx);
    ctx.db.table('worker_tasks').update(task.id,{status:'FAILED',error:'network timeout',attempts:3});
    assert.equal(retryRecoverableWorkerTasks(ctx,true),0);
    ctx.db.table('worker_tasks').update(task.id,{status:'RUNNING',action:'draft',attempts:1,workflow_run_id:null});
    recoverWorkerTasks(ctx); await waitForWorkerTasks(ctx);
    assert.equal(ctx.db.table('worker_tasks').require(task.id).status,'FAILED');
    assert.match(ctx.db.table('worker_tasks').require(task.id).error!,/已保留当前内容/);
    ctx.db.close();
  });
  it('migration preserves account/business data and only creates paused explicit-duty workers', () => {
    const { ctx, account, same, other } = setup();
    ctx.db.raw.exec('DROP TABLE worker_tasks; DROP TABLE worker_account_grants; DROP TABLE workers; DELETE FROM schema_migrations WHERE version=14;');
    ctx.db.table('xhs_accounts').update(account.id, { duties: ['content'] });
    ctx.db.table('xhs_accounts').update(same.id, { duties: [] });
    ctx.db.table('xhs_accounts').update(other.id, { duties: ['sales'], removed_at: ctx.clock.iso() });
    const lead = seedLead(ctx, { dealer_id: account.dealer_id, platform_user_id: 'preserve' });
    seedAssignment(ctx, { lead_id: lead.id, account_id: account.id });
    const accountsBefore = ctx.db.table('xhs_accounts').findMany();
    const assignmentsBefore = ctx.db.table('lead_assignments').findMany();
    assert.ok(MIGRATIONS.some(migration => migration.version === 14));
    assert.deepEqual(ctx.db.migrate(), [14]); assert.deepEqual(ctx.db.migrate(), []);
    assert.deepEqual(ctx.db.table('xhs_accounts').findMany(), accountsBefore);
    assert.deepEqual(ctx.db.table('lead_assignments').findMany(), assignmentsBefore);
    assert.deepEqual(ctx.db.table('leads').require(lead.id), lead);
    const workers = ctx.db.table('workers').findMany(); assert.equal(workers.length, 1); assert.equal(workers[0]!.status, 'paused');
    assert.deepEqual(getWorker(ctx, workers[0]!.id).account_ids, [account.id]);
    ctx.db.close();
  });
  it('legacy duty compatibility creates paused workers but ordinary business no longer uses metadata as permission', () => {
    const { ctx, account } = setup();
    setAccountDuties(ctx, account.id, [], 'operator');
    assert.equal(hasAccountDuty(ctx, account.id, 'content'), true);
    assert.equal(getWorker(ctx, `wrk_legacy_${account.id}`).status, 'paused');
    updateWorker(ctx, `wrk_legacy_${account.id}`, { status: 'active' }, 'operator');
    setAccountDuties(ctx, account.id, ['sales'], 'operator');
    assert.equal(getWorker(ctx, `wrk_legacy_${account.id}`).status, 'paused');
    ctx.db.close();
  });
});
