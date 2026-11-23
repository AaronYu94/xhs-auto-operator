import assert from 'node:assert/strict';
import { Script } from 'node:vm';
import { describe, it } from 'node:test';
import { createTestContext, type TestContext } from '../../helpers/context.ts';
import { dealerIdByKey, loadDealerFixture } from '../../helpers/fixtures.ts';
import { createWorker, forkWorker, updateWorker } from '../../../src/operator/workers.ts';
import { workersPage } from '../../../src/server/pages/workers.ts';
import { accountsPage } from '../../../src/server/pages/accounts.ts';
import { WORKERS_JS } from '../../../src/server/workers-js.ts';
import { ACCOUNT_ONBOARDING_JS } from '../../../src/server/account-onboarding-js.ts';
import type { PageEnv } from '../../../src/server/pages/shell.ts';
import type { RequestContext } from '../../../src/server/http.ts';

function setup() {
  const ctx = createTestContext();
  const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
  return { ctx, dealerId };
}
function render(ctx: TestContext, dealerId: string, workerId?: string, accountPage = false): string {
  const env = { runtime: { ctx, config: { warnings: [] } }, options: { auth_enabled: true } } as unknown as PageEnv;
  const rc = { query: new URLSearchParams({ dealer: dealerId }), params: workerId ? { id: workerId } : {}, req: { headers: {} }, operator: 'op' } as unknown as RequestContext;
  return String((accountPage ? accountsPage : workersPage)(env, rc).html);
}
function config(html: string): Record<string, any> {
  const raw = /data-workers="([^"]+)"/.exec(html)![1]!;
  return JSON.parse(raw.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
}

describe('Workers console', () => {
  it('shows a useful empty state without accounts and leaves creation available', () => {
    const { ctx, dealerId } = setup();
    try {
      for (const a of ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId })) ctx.db.table('xhs_accounts').update(a.id, { status: 'paused' });
      const html = render(ctx, dealerId);
      assert.match(html, /创建第一个分工/);
      assert.match(html, /empty rv-empty/);
      assert.match(html, /连接共享账号/);
      assert.match(html, /data-worker-create/);
      assert.equal((html.match(/data-worker-create/g) ?? []).length, 1, 'empty state has one creation entry');
      assert.doesNotMatch(html.replace(/data-workers="[^"]*"/g, ''), /新建 Worker|Fork Worker|选择一个 Worker/);
      assert.ok(config(html).accounts.every((a: { available: boolean }) => !a.available));
    } finally { ctx.db.close(); }
  });
  it('escapes configuration, scopes resources and exposes only typed actions', () => {
    const { ctx, dealerId } = setup();
    try {
      const account = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId })[0]!;
      const worker = createWorker(ctx, dealerId, { name: '<img src=x onerror=alert(1)>', instructions: '</script><script>alert(1)</script>', duties: ['content'], account_ids: [account.id], status: 'active' }, 'test');
      const html = render(ctx, dealerId, worker.id), data = config(html);
      assert.equal((html.match(/class="btn btn-primary(?: |")/g) ?? []).length, 1, 'selected responsibility exposes one primary action');
      assert.ok(!html.includes('<img src=x'));
      assert.ok(!html.includes('</script><script>alert(1)'));
      assert.equal(data.worker.name, worker.name);
      assert.deepEqual(data.actions.map((a: { id: string }) => a.id), ['research', 'discovery', 'voice', 'draft', 'qualification']);
      assert.ok(data.accounts.every((a: { id: string }) => ctx.db.table('xhs_accounts').require(a.id).dealer_id === dealerId));
      assert.match(html, /可手动执行：学习账号风格、生成内容草稿/);
      assert.match(html, /尚无|当前没有任务/);
    } finally { ctx.db.close(); }
  });
  it('keeps paused account grants visible and disables execution for a paused fork', () => {
    const { ctx, dealerId } = setup();
    try {
      const account = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId })[0]!;
      const original = createWorker(ctx, dealerId, { name: '内容同事', duties: ['content'], account_ids: [account.id], status: 'active' }, 'test');
      const copy = forkWorker(ctx, original.id, { name: '内容副本' }, 'test');
      ctx.db.table('xhs_accounts').update(account.id, { status: 'paused' });
      const html = render(ctx, dealerId, copy.id), data = config(html);
      assert.match(html, /独立任务记录/);
      assert.match(html, /data-worker-task disabled/);
      assert.match(html, /账号已暂停/);
      assert.deepEqual(data.worker.account_ids, [account.id]);
      assert.equal(data.accounts.find((a: { id: string }) => a.id === account.id).available, false);
    } finally { ctx.db.close(); }
  });
  it('shows the same active worker sales grant in account settings and execution settings', () => {
    const { ctx, dealerId } = setup();
    try {
      const account = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId })[0]!;
      ctx.db.table('xhs_accounts').update(account.id, { duties: [] });
      const worker = createWorker(ctx, dealerId, { name: '销售顾问', duties: ['sales'], account_ids: [account.id], status: 'active' }, 'test');
      const accountPanel = () => render(ctx, dealerId, undefined, true).split(`id="account-${account.id}"`)[1]!.split('</article>')[0]!;
      assert.match(accountPanel(), /销售跟进已授权/);
      assert.match(accountPanel(), /#sales-authorization">管理销售授权/);
      const settings = render(ctx, dealerId, worker.id);
      assert.match(settings, /销售跟进已授权/);
      const sales = config(settings).duties.find((duty: { id: string }) => duty.id === 'sales');
      assert.match(sales.description, /启用分工后.*收取客户回复.*自动跟进.*私信/);
      updateWorker(ctx, worker.id, { status: 'paused' }, 'test');
      assert.match(accountPanel(), /销售跟进未授权/);
      assert.doesNotMatch(render(ctx, dealerId, worker.id), /销售跟进已授权/);
    } finally { ctx.db.close(); }
  });
  it('rejects a worker from a different selected dealer', () => {
    const { ctx, dealerId } = setup();
    try {
      const other = ctx.db.table('dealers').findMany({}).find(d => d.id !== dealerId)!;
      const worker = createWorker(ctx, other.id, { name: '另一门店' }, 'test');
      assert.throws(() => render(ctx, dealerId, worker.id), /not found/);
    } finally { ctx.db.close(); }
  });
  it('account onboarding owns identity and owner, not worker duties or fork', () => {
    const { ctx, dealerId } = setup();
    try {
      const html = render(ctx, dealerId, undefined, true);
      assert.ok(!html.includes('data-account-duties'));
      assert.ok(!html.includes('data-source-account'));
      assert.ok(!ACCOUNT_ONBOARDING_JS.includes('duties:'));
      assert.match(ACCOUNT_ONBOARDING_JS, /salesperson_name:input.value.trim\(\)/);
    } finally { ctx.db.close(); }
  });
  it('SSR humanizes failed task results and never renders stored diagnostic JSON', () => {
    const { ctx, dealerId } = setup();
    try {
      const account = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId })[0]!;
      const worker = createWorker(ctx, dealerId, { name: '获客同事', duties: ['discovery'], account_ids: [account.id] }, 'test');
      ctx.db.table('worker_tasks').insert({ id: 'wtask_console_test', worker_id: worker.id, action: 'discovery', account_id: account.id, target_id: null, instructions: '', request_key: 'test', status: 'FAILED', output: { result_details: { result: { blocked: { reason: 'REQUIRES_AUTH get_feed_detail http://127.0.0.1:18060/mcp' }, runs: [], leads_touched: [] } }, secret: 'PRIVATE_RAW_PAYLOAD' }, error: 'REQUIRES_AUTH get_feed_detail http://127.0.0.1:18060/mcp', workflow_run_id: null, actor: 'test', attempts: 1, created_at: ctx.clock.iso(), updated_at: ctx.clock.iso() });
      const html = render(ctx, dealerId, worker.id);
      assert.match(html, /扫码登录/);
      assert.doesNotMatch(html, /get_feed_detail|127\.0\.0\.1:18060|PRIVATE_RAW_PAYLOAD|技术明细/);
    } finally { ctx.db.close(); }
  });
  it('ships syntactically valid standalone browser handlers', () => {
    assert.doesNotThrow(() => new Script(WORKERS_JS));
    assert.doesNotThrow(() => new Script(ACCOUNT_ONBOARDING_JS));
  });
});
