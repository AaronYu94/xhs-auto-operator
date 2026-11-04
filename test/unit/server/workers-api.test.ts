import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createRuntime } from '../../../src/app/bootstrap.ts';
import { loadConfig } from '../../../src/app/config.ts';
import { startServer } from '../../../src/server/app.ts';
import { loadDealerFixture } from '../../helpers/fixtures.ts';
import { waitForWorkerTasks } from '../../../src/operator/workers.ts';

it('Workers HTTP routes require session/CSRF and acknowledge persisted manual tasks', async () => {
  const runtime = await createRuntime(loadConfig({ APP_ENV: 'test', DATABASE_PATH: ':memory:', CONSOLE_PASSWORD: 'test-password', SESSION_SECRET: 'workers-test-session-secret-more-than-32-characters', SCHEDULER_ENABLED: 'false', LOG_LEVEL: 'silent' }));
  loadDealerFixture(runtime.ctx);
  const account = runtime.ctx.db.table('xhs_accounts').findMany()[0]!;
  const server = await startServer(runtime, { host: '127.0.0.1', port: 0 });
  try {
    const path = `/api/dealers/${account.dealer_id}/workers`;
    assert.equal((await fetch(server.url + path)).status, 401);
    assert.equal((await fetch(server.url + `/api/dealers/${account.dealer_id}/task-progress`)).status, 401);
    const login = await fetch(server.url + '/login', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-console-request': '1' }, body: new URLSearchParams({ name: '测试', password: 'test-password', next: '/' }).toString() });
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    assert.equal((await fetch(server.url + path, { method: 'POST', headers: { cookie }, body: '{}' })).status, 403);
    const headers = { cookie, 'content-type': 'application/json', 'x-console-request': '1' };
    const invalid = await fetch(server.url + path, { method: 'POST', headers, body: JSON.stringify({ name: ' ' }) });
    assert.equal(invalid.status, 422);
    const invalidBody = await invalid.json() as { error: { code: string; display_message: string; details: unknown } };
    assert.equal(invalidBody.error.code, 'validation_error');
    assert.match(invalidBody.error.display_message, /请输入有效文本/);
    assert.deepEqual(invalidBody.error.details, { path: 'name' });
    const created = await fetch(server.url + path, { method: 'POST', headers, body: JSON.stringify({ name: 'API Worker', duties: ['discovery'], account_ids: [account.id], status: 'active' }) });
    assert.equal(created.status, 201);
    const { worker } = await created.json() as { worker: { id: string } };
    const response = await fetch(server.url + `/api/workers/${worker.id}/tasks`, { method: 'POST', headers, body: JSON.stringify({ action: 'research', account_id: account.id, request_key: 'api-once' }) });
    assert.equal(response.status, 202);
    const { task } = await response.json() as { task: { id: string } };
    assert.ok(runtime.ctx.db.table('worker_tasks').get(task.id));
    const progress = await fetch(server.url + `/api/dealers/${account.dealer_id}/task-progress`, { headers: { cookie } });
    assert.equal(progress.status, 200);
    const snapshot = await progress.json() as { tasks: {id: string; label: string}[] };
    assert.ok(snapshot.tasks.some(t => t.id === task.id && t.label === '研究公开内容'));
    assert.doesNotMatch(JSON.stringify(snapshot), /instructions|account_id|output|request_key/);
    assert.equal((await fetch(server.url + '/api/dealers/missing/task-progress', { headers: { cookie } })).status, 404);
    await waitForWorkerTasks(runtime.ctx);
    const result = await fetch(server.url + `/api/workers/${worker.id}/tasks`, { headers: { cookie } });
    const { tasks } = await result.json() as { tasks: { id: string; workflow_run_id: string }[] };
    assert.equal(tasks[0]?.id, task.id); assert.ok(tasks[0]?.workflow_run_id);
    const workflowDetail = await fetch(server.url + `/api/workflow-runs/${tasks[0]!.workflow_run_id}`, { headers: { cookie } });
    const workflowBody = await workflowDetail.json() as { cancellation: { supported: boolean; can_cancel: boolean; requested_at: string | null } };
    assert.deepEqual(workflowBody.cancellation, { supported: false, can_cancel: false, requested_at: null });
    for (const control of ['resume', 'cancel']) {
      const denied = await fetch(server.url + `/api/workflow-runs/${tasks[0]!.workflow_run_id}/${control}`, { method: 'POST', headers, body: JSON.stringify({ reason: 'test' }) });
      assert.equal(denied.status, 409);
    }
    const forked = await fetch(server.url + `/api/workers/${worker.id}/fork`, { method: 'POST', headers, body: '{}' });
    assert.equal(forked.status, 201);
    const copy = await forked.json() as { worker: { status: string } };
    assert.equal(copy.worker.status, 'paused');
    const originalAudit = runtime.ctx.audit.event;
    const originalLog = runtime.ctx.log.error;
    const logs: { message: string; data?: Record<string, unknown> }[] = [];
    try {
      runtime.ctx.audit.event = () => { throw new Error('PRIVATE_PROVIDER_ENDPOINT_AND_SECRET'); };
      runtime.ctx.log.error = (message, data) => { logs.push({ message, data }); };
      const failed = await fetch(server.url + path, { method: 'POST', headers, body: JSON.stringify({ name: 'Unexpected failure' }) });
      assert.equal(failed.status, 500);
      const failedBody = await failed.json() as { error: { code: string; message: string } };
      assert.equal(failedBody.error.code, 'internal_error');
      assert.equal(failedBody.error.message, '服务器内部错误，请查看服务日志');
      assert.doesNotMatch(JSON.stringify(failedBody), /PRIVATE_PROVIDER/);
      assert.ok(logs.some(log => log.message === 'http.error' && String(log.data?.error).includes('PRIVATE_PROVIDER_ENDPOINT_AND_SECRET')), 'unexpected failure reaches centralized HTTP logging');
    } finally {
      runtime.ctx.audit.event = originalAudit;
      runtime.ctx.log.error = originalLog;
    }

  } finally { await server.close(); await runtime.close(); }
});
