import { layout } from '../../../src/server/render.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { agentStatus, themeFromRequest, honestBanners } from '../../../src/server/pages/shell.ts';
import type { RequestContext } from '../../../src/server/http.ts';
import { createTestContext } from '../../helpers/context.ts';
import { dealerIdByKey, loadDealerFixture } from '../../helpers/fixtures.ts';

const rcWithCookie = (cookie?: string) => ({ req: { headers: cookie === undefined ? {} : { cookie } } }) as unknown as RequestContext;

describe('shell: theme and Steer status', () => {
  it('the theme follows the operator’s explicit choice only', () => {
    assert.equal(themeFromRequest(rcWithCookie()), null);
    assert.equal(themeFromRequest(rcWithCookie('xhs_console_session=a; st_theme=dark')), 'dark');
    assert.equal(themeFromRequest(rcWithCookie('st_theme=light')), 'light');
    assert.equal(themeFromRequest(rcWithCookie('st_theme=purple')), null);
  });

  it('the status bar reports real workflow runs: running, else the last finished one, else idle', () => {
    const ctx = createTestContext();
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const idle = agentStatus(ctx, dealerId);
    assert.equal(idle.running, false);
    assert.match(idle.html, /暂无执行记录/);
    assert.equal(idle.since, null);

    const iso = ctx.clock.iso();
    ctx.db.run("INSERT INTO workflow_runs (id, workflow, dealer_id, trigger, status, started_at, finished_at) VALUES ('wf_done', 'lead_discovery', ?, 'manual', 'SUCCEEDED', ?, ?)", dealerId, iso, iso);
    const last = agentStatus(ctx, dealerId);
    assert.equal(last.running, false);
    assert.match(last.html, /最近任务完成了<b>公开内容发现线索<\/b>/);
    assert.equal(last.since, iso);

    ctx.db.run("INSERT INTO workflow_runs (id, workflow, dealer_id, trigger, status, started_at) VALUES ('wf_run', 'content_publishing', ?, 'schedule', 'RUNNING', ?)", dealerId, iso);
    const running = agentStatus(ctx, dealerId);
    assert.equal(running.running, true);
    assert.match(running.html, /正在执行：<b>撰写审核发布内容<\/b>/);
  });
});

it('connection notices live in the header indicator while other warnings remain visible', () => {
  const html = layout({ title:'账号',active:'accounts',dealerId:null,dealers:[],operator:'测试',authEnabled:true,provider:{name:'mcp',mode:'live'},exceptions:0,h1:'账号',subtitle:'',body:'',banners:[{tone:'amber',placement:'connection',html:'连接待复检'},{tone:'violet',html:'演示数据'}] });
  assert.match(html, /class="connection-indicator"/);
  assert.match(html, /aria-label="账号连接需要关注"/);
  assert.match(html, /class="connection-popover"><strong>账号连接<\/strong><p>连接待复检/);
  assert.doesNotMatch(html, /class="banner banner-amber"/);
  assert.match(html, /class="banner banner-violet">演示数据/);
});

it('one working research connection does not hide an account needing login', () => {
  const ctx = createTestContext();
  const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
  const account = ctx.db.table('xhs_accounts').findMany({dealer_id:dealerId})[0]!;
  ctx.db.table('xhs_accounts').update(account.id, {auth_state:'requires_auth',auth_checked_at:ctx.clock.iso()});
  const liveCtx = {...ctx, xhs:{...ctx.xhs, name:'test-live', mode:'live'}};
  const env = {runtime:{ctx:liveCtx,config:{warnings:[]}},options:{auth_enabled:true}} as unknown as Parameters<typeof honestBanners>[0];
  const notices = honestBanners(env,ctx.db.table('dealers').get(dealerId)!,'accounts');
  assert.ok(notices.some(n=>n.placement==='connection' && n.html.includes('需要重新登录')));
  ctx.db.close();
});
