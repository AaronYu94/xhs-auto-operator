import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createWorld, seedSignalLead } from '../unit/outreach/helpers.ts';
import { outreachReviewToken, prepareOutreach, reviewOutreachBatch } from '../../src/skills/sales/outreach/index.ts';
import type { Outreach } from '../../src/core/types.ts';
const version = (o: Outreach) => ({ id: o.id, expected_updated_at: o.updated_at, snapshot_token: outreachReviewToken(o) });
async function setup() {
  const w = createWorld({ send_messages: true });
  let sends = 0;
  w.ctx.xhs.sendMessage = async () => { sends++; throw new Error('batch must never send'); };
  const rows: Outreach[] = [];
  for (let i = 0; i < 4; i++) {
    const lead = seedSignalLead(w, { user: `batch-${i}`, owner: 'xhs-hz-sales-wang' });
    const row = await prepareOutreach(w.ctx, lead.id);
    rows.push(w.ctx.db.table('outreach').update(row.id, { status: 'READY_FOR_REVIEW', message: `您好，我是销售顾问，想了解您的购车需求。${['您想什么时候看车？', '您平时几个人用车？', '您更关注空间还是续航？', '您主要在哪些路况用车？'][i]}` }));
  }
  return { w, rows, sends: () => sends };
}
it('mixed valid, missing, same-millisecond stale, blocked and replay never send', async () => {
  const { w, rows, sends } = await setup();
  const items = rows.map(version);
  w.ctx.db.table('outreach').update(rows[1].id, { message: '同一毫秒修改的内容' });
  assert.equal(w.ctx.db.table('outreach').require(rows[1].id).updated_at, rows[1].updated_at);
  w.ctx.db.table('leads').update(rows[2].lead_id, { suppressed: true });
  const results = await reviewOutreachBatch(w.ctx, w.dealerId, [...items, { ...items[0], id: 'missing' }], 'approve', 'tester');
  assert.deepEqual(results.map(r => r.status), ['applied', 'conflict', 'blocked', 'applied', 'not_found']);
  const replay = await reviewOutreachBatch(w.ctx, w.dealerId, [items[0]], 'approve', 'tester');
  assert.equal(replay[0].status, 'conflict');
  assert.equal(sends(), 0);
});
it('reject and duplicate submission do not repeat state changes', async () => {
  const { w, rows, sends } = await setup();
  const item = version(rows[0]);
  assert.equal((await reviewOutreachBatch(w.ctx, w.dealerId, [item], 'reject', 'tester'))[0].status, 'applied');
  assert.equal((await reviewOutreachBatch(w.ctx, w.dealerId, [item], 'reject', 'tester'))[0].status, 'conflict');
  const current = w.ctx.db.table('outreach').require(item.id);
  assert.equal((await reviewOutreachBatch(w.ctx, w.dealerId, [version(current)], 'reject', 'tester'))[0].status, 'unchanged');
  assert.equal(sends(), 0);
});
it('foreign dealer anywhere rejects entire batch before mutation; duplicate and >50 rejected', async () => {
  const { w, rows } = await setup();
  const other = w.ctx.db.table('dealers').findMany().find(d => d.id !== w.dealerId)!;
  w.ctx.db.table('leads').update(rows[1].lead_id, { dealer_id: other.id });
  await assert.rejects(reviewOutreachBatch(w.ctx, w.dealerId, rows.slice(0, 2).map(version), 'reject', 'tester'));
  assert.equal(w.ctx.db.table('outreach').require(rows[0].id).status, rows[0].status);
  await assert.rejects(reviewOutreachBatch(w.ctx, w.dealerId, Array(51).fill(version(rows[0])), 'approve', 'tester'));
  await assert.rejects(reviewOutreachBatch(w.ctx, w.dealerId, [version(rows[0]), version(rows[0])], 'approve', 'tester'));
  await assert.rejects(reviewOutreachBatch(w.ctx, w.dealerId, [], 'approve', 'tester'));
});
it('unknown outcomes are blocked even for rejection', async () => {
  const { w, rows } = await setup();
  const row = w.ctx.db.table('outreach').update(rows[0].id, { blocked_reason: '发送结果未知：正在提交，请等待结果' });
  assert.equal((await reviewOutreachBatch(w.ctx, w.dealerId, [version(row)], 'reject', 'tester'))[0].status, 'blocked');
  assert.equal(w.ctx.db.table('outreach').require(row.id).blocked_reason, row.blocked_reason);
});
it('rechecks the current and later items after capability awaits, including suppression', async () => {
  const { w, rows, sends } = await setup();
  const base = w.ctx.xhs;
  const proxy = Object.create(base) as typeof base;
  let release!: () => void;
  let entered!: () => void;
  const gate = new Promise<void>(r => release = r);
  const ready = new Promise<void>(r => entered = r);
  proxy.capabilities = async (...args) => { entered(); await gate; return base.capabilities(...args); };
  w.ctx.xhs = proxy;
  const pending = reviewOutreachBatch(w.ctx, w.dealerId, rows.slice(0, 2).map(version), 'approve', 'tester');
  await ready;
  w.ctx.db.table('outreach').update(rows[0].id, { message: '另一个人已修改' });
  w.ctx.db.table('outreach').update(rows[1].id, { message: '稍后的项目已修改' });
  release();
  assert.deepEqual((await pending).map(r => r.status), ['conflict', 'conflict']);
  assert.equal(sends(), 0);
});
it('simultaneous approval requests apply once and never send', async () => {
  const { w, rows, sends } = await setup();
  const item = version(rows[0]);
  const results = await Promise.all([reviewOutreachBatch(w.ctx, w.dealerId, [item], 'approve', 'tester'), reviewOutreachBatch(w.ctx, w.dealerId, [item], 'approve', 'tester')]);
  assert.deepEqual(results.map(r => r[0].status).sort(), ['applied', 'conflict']);
  assert.equal(sends(), 0);
});
it('HTTP route requires authentication, CSRF and valid bounded snapshots', async () => {
  const { createServer } = await import('../../src/server/app.ts');
  const { loadConfig } = await import('../../src/app/config.ts');
  const { signSession, SESSION_COOKIE } = await import('../../src/server/auth.ts');
  const { w, rows, sends } = await setup();
  const config = loadConfig({ APP_ENV: 'development', DATABASE_PATH: ':memory:', XHS_PROVIDER: 'none', LOG_LEVEL: 'silent', CONSOLE_PASSWORD: 'test-only-password', SESSION_SECRET: 'test-only-secret-01234567890123456789' });
  const runtime = { ctx: w.ctx, config } as unknown as import('../../src/server/runtime.ts').ServerRuntime;
  const server = createServer(runtime, { auth_enabled: true, cookie_secure: false });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as import('node:net').AddressInfo;
  const url = `http://127.0.0.1:${address.port}/api/outreach/batch-review`;
  const cookie = `${SESSION_COOKIE}=${signSession(server.consoleOptions.session_secret, { sub: 'tester', exp: Date.now() + 60000 })}`;
  const input = { dealer_id: w.dealerId, action: 'approve', items: [version(rows[0])] };
  const post = (body: unknown, headers: Record<string, string>) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  try {
    assert.equal((await post(input, { 'x-console-request': '1' })).status, 401);
    assert.equal((await post(input, { cookie })).status, 403);
    assert.equal((await post({ ...input, items: [] }, { cookie, 'x-console-request': '1' })).status, 422);
    assert.equal((await post({ ...input, items: [{ ...version(rows[0]), snapshot_token: '' }] }, { cookie, 'x-console-request': '1' })).status, 422);
    const response = await post(input, { cookie, 'x-console-request': '1' });
    assert.equal(response.status, 200);
    assert.equal(((await response.json()) as { results: { status: string }[] }).results[0].status, 'applied');
    assert.equal(sends(), 0);
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});
