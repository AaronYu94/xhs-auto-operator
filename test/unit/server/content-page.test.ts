/**
 * 内容 page: one surface at a time. Tabs carry the real counts, the page opens on the work that waits, notes look
 * like the notes they will become (cover line + title + status), and a store with no vehicles is told why the AI
 * cannot write about price or stock.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { contentPage, postDetailPage } from '../../../src/server/pages/content.ts';
import type { PageEnv } from '../../../src/server/pages/shell.ts';
import type { Reply, RequestContext } from '../../../src/server/http.ts';
import type { PostStatus } from '../../../src/core/types.ts';
import { createTestContext, type TestContext } from '../../helpers/context.ts';
import { accountIdByPlatformId, dealerIdByKey, loadDealerFixture } from '../../helpers/fixtures.ts';

function renderReply(ctx: TestContext, dealerId: string, query: Record<string, string> = {}, cookie = ''): Reply {
  const env = { runtime: { ctx, config: { warnings: [] } }, options: { auth_enabled: true, cookie_secure: true } } as unknown as PageEnv;
  const rc = { query: new URLSearchParams({ dealer: dealerId, ...query }), params: {}, req: { headers: { cookie } }, operator: 'op' } as unknown as RequestContext;
  return contentPage(env, rc);
}

function render(ctx: TestContext, dealerId: string, query: Record<string, string> = {}, cookie = ''): string {
  return String(renderReply(ctx, dealerId, query, cookie).html);
}

function seedPost(ctx: TestContext, dealerId: string, accountId: string, status: PostStatus, title: string, cover = ''): string {
  const id = `post_${status}_${title}`;
  const now = ctx.clock.iso();
  ctx.db.table('posts').insert({
    id,
    dealer_id: dealerId,
    account_id: accountId,
    plan_id: null,
    slot_date: now.slice(0, 10),
    pillar: 'buying_guide',
    topic: `general:buying_guide:${title}`,
    angle: '',
    model: null,
    title: status === 'PLANNED' ? '' : title,
    body: status === 'PLANNED' ? '' : '正文',
    tags: [],
    cover_text: cover,
    fact_refs: [],
    status,
    review:
      status === 'IN_REVIEW'
        ? {
            fact_check: { passed: true, issues: [], verified_claims: [] },
            duplicate_check: { passed: true, max_similarity: 0.1 },
            compliance: { passed: true, issues: [] },
            reviewed_at: now,
          }
        : null,
    approval_policy: 'REVIEW_REQUIRED',
    platform_note_id: null,
    scheduled_for: null,
    published_at: null,
    metrics: { views: 0, likes: 0, collects: 0, comments: 0, shares: 0 },
    metrics_updated_at: null,
    engine: 'rules',
    created_at: now,
    updated_at: now,
  });
  return id;
}

describe('内容 page', () => {
  it('opens on the work that waits, with counted tabs', () => {
    const ctx = createTestContext();
    const summary = loadDealerFixture(ctx);
    const dealerId = dealerIdByKey(summary, 'hz-bmw');
    const accountId = accountIdByPlatformId(summary, 'xhs-hz-official');
    seedPost(ctx, dealerId, accountId, 'IN_REVIEW', '待批准', '置换补贴最高 8000');
    seedPost(ctx, dealerId, accountId, 'PLANNED', '还没写的选题');

    const html = render(ctx, dealerId);
    assert.match(html, /class="view-tabs"/);
    for (const t of ['本周计划', '待处理', '已发布', '评论回复']) assert.ok(html.includes(t), `tab ${t}`);
    assert.match(html, /待处理<span class="tab-n">1<\/span>/, 'the tab counts real posts');
    assert.match(html, /<h2 class="section-title">待处理/, 'and the page lands there');
    // What the page is for lives behind the 「?」 next to the title, not written out under it.
    assert.match(html, /<h1 class="topbar-title">内容<details class="hint">/, 'the title carries the explanation');
    assert.match(html, /管理账号的内容计划、草稿审核和发布记录/, 'and the explanation is inside it');
    assert.match(html, /<span class="subtitle">杭州宝马中心<\/span>/, 'the subtitle is the store, nothing else');
  });

  it('shows a note as a note: cover line, title, status and the check result', () => {
    const ctx = createTestContext();
    const summary = loadDealerFixture(ctx);
    const dealerId = dealerIdByKey(summary, 'hz-bmw');
    const accountId = accountIdByPlatformId(summary, 'xhs-hz-official');
    const id = seedPost(ctx, dealerId, accountId, 'IN_REVIEW', '本周到店礼', '到店礼与置换补贴');

    const html = render(ctx, dealerId, { view: 'todo' });
    assert.match(html, /class="note-cover"/);
    assert.match(html, /note-cover-text">到店礼与置换补贴/, 'the cover shows the cover line, like the real note will');
    assert.match(html, /note-title">本周到店礼/);
    assert.match(html, /✓ 事实核查/);
    assert.match(html, /✓ 合规/);
    assert.match(html, new RegExp(`/content/posts/${id}`));
    assert.match(html, /查看并审核/);
  });

  it('the week view is a board: one row per account, one column per day', () => {
    const ctx = createTestContext();
    const summary = loadDealerFixture(ctx);
    const dealerId = dealerIdByKey(summary, 'hz-bmw');
    const accountId = accountIdByPlatformId(summary, 'xhs-hz-official');
    seedPost(ctx, dealerId, accountId, 'PLANNED', '本周选题');

    const html = render(ctx, dealerId, { view: 'week' });
    assert.match(html, /class="board"/);
    assert.match(html, /board-head is-today|is-today/, 'today is marked');
    assert.match(html, /本周 1 篇/, 'each account row says how many notes it has this week');
    assert.match(html, /本周选题/);
  });

  it('says why the AI cannot write about price or stock without vehicles, and never repeats the open tab as the action', () => {
    const ctx = createTestContext();
    const summary = loadDealerFixture(ctx);
    const dealerId = dealerIdByKey(summary, 'hz-bmw');
    const accountId = accountIdByPlatformId(summary, 'xhs-hz-official');
    ctx.db.run('DELETE FROM vehicles');
    seedPost(ctx, dealerId, accountId, 'IN_REVIEW', '待批准');

    const onTodo = render(ctx, dealerId, { view: 'todo' });
    assert.match(onTodo, /我还没有你们的车型资料，所以笔记里不会写价格、优惠和现车/);
    assert.match(onTodo, /class="rv-note"[\s\S]*href="\/setup\?dealer=[^"]+#vehicles">添加车型</, 'one button, straight to where cars are entered');
    assert.doesNotMatch(onTodo, /处理 1 篇待处理笔记/, 'the primary action never points at the tab already open');

    const onWeek = render(ctx, dealerId, { view: 'week' });
    assert.match(onWeek, /处理 1 篇待处理笔记/);
  });

  it('empty states explain what will appear there', () => {
    const ctx = createTestContext();
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');

    const week = render(ctx, dealerId, { view: 'week' });
    assert.match(week, /这一周还没有排选题/);
    assert.match(render(ctx, dealerId, { view: 'todo' }), /暂无待处理笔记/);
    assert.match(render(ctx, dealerId, { view: 'published' }), /还没有已发布的笔记/);
    assert.match(render(ctx, dealerId, { view: 'replies' }), /没有待回复的评论/);
  });
});

it('renders a bounded desktop week and a mobile agenda with private photo covers and topic fallbacks', () => {
  const ctx = createTestContext();
  try {
    const fixture = loadDealerFixture(ctx);
    const dealer = dealerIdByKey(fixture, 'hz-bmw');
    const account = accountIdByPlatformId(fixture, 'xhs-hz-official');
    const photo = seedPost(ctx, dealer, account, 'IN_REVIEW', '真实封面');
    ctx.db.table('posts').update(photo, {images: ['/private/store/car.jpg']});
    seedPost(ctx, dealer, account, 'PLANNED', '周末出游');
    const html = render(ctx, dealer, {view:'week'});
    assert.match(html, /content-week-grid/);
    assert.match(html, /content-agenda/);
    assert.match(html, new RegExp('/api/posts/' + photo + '/cover'));
    assert.doesNotMatch(html, /private\/store/);
    assert.match(html, /note-cover-text[^>]*>周末出游/);
  } finally { ctx.db.close(); }
});

it('gives empty review, publication and reply views a relevant next destination', () => {
  const ctx=createTestContext();
  try {
    const fixture=loadDealerFixture(ctx),dealer=dealerIdByKey(fixture,'hz-bmw');
    assert.match(render(ctx,dealer,{view:'todo'}),/创作一篇图文/);
    assert.match(render(ctx,dealer,{view:'published'}),/查看待处理笔记/);
    assert.match(render(ctx,dealer,{view:'replies'}),/查看已发布笔记/);
  } finally {ctx.db.close();}
});

it('keeps archived-account posts visible in the counted weekly calendar', () => {
  const ctx=createTestContext();
  try {
    const fixture=loadDealerFixture(ctx),dealer=dealerIdByKey(fixture,'hz-bmw');
    const account=accountIdByPlatformId(fixture,'xhs-hz-official');
    seedPost(ctx,dealer,account,'IN_REVIEW','归档前的真实内容');
    ctx.db.table('xhs_accounts').update(account,{removed_at:ctx.clock.iso()});
    const html=render(ctx,dealer,{view:'week',account_id:''});
    assert.match(html,/历史账号/);
    assert.match(html,/归档前的真实内容/);
    assert.match(html,/本周 1 篇/);
  } finally {ctx.db.close();}
});

it('counts the whole review queue and paginates beyond sixty posts', () => {
  const ctx=createTestContext();
  try {
    const fixture=loadDealerFixture(ctx),dealer=dealerIdByKey(fixture,'hz-bmw'),account=accountIdByPlatformId(fixture,'xhs-hz-official');
    for(let i=0;i<65;i++)seedPost(ctx,dealer,account,'IN_REVIEW','待审'+String(i).padStart(3,'0'));
    const first=render(ctx,dealer,{view:'todo'}),second=render(ctx,dealer,{view:'todo',todo_page:'2'});
    assert.match(first,/待处理<span class="tab-n">65<\/span>/);
    assert.match(first,/共 65 条，当前显示第 1–60 条/);
    assert.match(first,/todo_page=2/);
    assert.match(second,/共 65 条，当前显示第 61–65 条/);
    assert.equal((first.match(/class="note"/g)||[]).length,60);
    assert.equal((second.match(/class="note"/g)||[]).length,5);
    assert.match(first,/已发布 · 近90天/);
  } finally {ctx.db.close();}
});

it('counts and paginates all pending public replies beyond the fifty-row presentation limit', () => {
  const ctx=createTestContext();
  try {
    const fixture=loadDealerFixture(ctx),dealer=dealerIdByKey(fixture,'hz-bmw'),account=accountIdByPlatformId(fixture,'xhs-hz-official');
    const post=seedPost(ctx,dealer,account,'PUBLISHED','自家笔记');
    const at=ctx.clock.iso();
    ctx.db.run(`INSERT INTO public_posts(id,platform,platform_post_id,title,content,author_platform_user_id,author_nickname,own_post_id,fetched_at) VALUES(?,?,?,?,?,?,?,?,?)`,'ppost_reply_count','xiaohongshu','count-note','自家笔记','','own','本店',post,at);
    for(let i=0;i<53;i++) {
      const id='reply-count-'+i;
      ctx.db.run(`INSERT INTO public_comments(id,platform,platform_comment_id,public_post_id,author_platform_user_id,author_nickname,content,prefilter_passed,fetched_at) VALUES(?,?,?,?,?,?,?,?,?)`,'pcmt_'+id,'xiaohongshu',id,'ppost_reply_count','customer-'+i,'客户','请问续航',1,at);
      ctx.db.run(`INSERT INTO engagement_replies(id,dealer_id,account_id,post_id,public_comment_id,message,status,capability_status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)`,'eng_'+id,dealer,account,post,'pcmt_'+id,'回复内容',i===52?'SENT':'READY_FOR_REVIEW','UNAVAILABLE',at,at);
    }
    const first=render(ctx,dealer,{view:'replies'}),second=render(ctx,dealer,{view:'replies',reply_page:'2'});
    assert.match(first,/评论回复<span class="tab-n">52<\/span>/);
    assert.match(first,/共 52 条，当前显示第 1–50 条/);
    assert.match(first,/reply_page=2/);
    assert.match(second,/共 52 条，当前显示第 51–52 条/);
    assert.equal((first.match(/class="reply-card"/g)||[]).length,50);
    assert.equal((second.match(/class="reply-card"/g)||[]).length,2);
  } finally {ctx.db.close();}
});


describe('account content scope', () => {
  it('keeps same-day accounts, counts, history and navigation separate', () => {
    const ctx = createTestContext();
    const summary = loadDealerFixture(ctx);
    const dealerId = dealerIdByKey(summary, 'hz-bmw');
    const accounts = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId });
    const [a, b] = accounts;
    assert.ok(a && b);
    seedPost(ctx, dealerId, a.id, 'IN_REVIEW', '范围甲');
    seedPost(ctx, dealerId, b.id, 'IN_REVIEW', '范围乙');
    const publishedA = seedPost(ctx, dealerId, a.id, 'PUBLISHED', '已发甲');
    const publishedB = seedPost(ctx, dealerId, b.id, 'PUBLISHED', '已发乙');
    for (const id of [publishedA, publishedB]) ctx.db.table('posts').update(id, { published_at: ctx.clock.iso() });
    for (const view of ['week', 'todo', 'published']) {
      const html = render(ctx, dealerId, { account_id: a.id, view });
      assert.ok(!html.includes('note-title">范围乙'));
      assert.ok(!html.includes('note-title">已发乙'));
      assert.match(html, /待处理<span class="tab-n">1<\/span>/);
      assert.match(html, /已发布 · 近90天<span class="tab-n">1<\/span>/);
      assert.ok(html.includes('account_id=' + a.id));
      assert.ok(html.includes('全部账号）'), 'dealer-wide write operations state their real scope');
    }
    const week = '2026-09-12';
    const navigation = render(ctx, dealerId, { account_id: a.id, view: 'week', week });
    assert.match(navigation, /account_id=[^" ]+&amp;view=week&amp;week=2026-09-19/);
    const env = { runtime: { ctx, config: { warnings: [] } }, options: { auth_enabled: true } } as unknown as PageEnv;
    const rc = { query: new URLSearchParams({ dealer: dealerId, account_id: a.id, view: 'published', week }), params: { id: publishedA }, req: { headers: {} }, operator: 'op' } as unknown as RequestContext;
    const detail = String(postDetailPage(env, rc).html);
    assert.ok(detail.includes('account_id=' + a.id + '&amp;view=published&amp;week=' + week));
    const at = ctx.clock.iso();
    for (const [account, post, suffix] of [[a.id, publishedA, '甲'], [b.id, publishedB, '乙']]) {
      ctx.db.run(`INSERT INTO public_posts(id,platform,platform_post_id,title,content,author_platform_user_id,author_nickname,own_post_id,fetched_at) VALUES(?,?,?,?,?,?,?,?,?)`, 'pp-'+suffix, 'xiaohongshu', suffix, suffix, '', 'own', '本店', post, at);
      ctx.db.run(`INSERT INTO public_comments(id,platform,platform_comment_id,public_post_id,author_platform_user_id,author_nickname,content,prefilter_passed,fetched_at) VALUES(?,?,?,?,?,?,?,?,?)`, 'pc-'+suffix, 'xiaohongshu', suffix, 'pp-'+suffix, 'customer', '客户', '评论'+suffix, 1, at);
      ctx.db.run(`INSERT INTO engagement_replies(id,dealer_id,account_id,post_id,public_comment_id,message,status,capability_status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)`, 'er-'+suffix, dealerId, account, post, 'pc-'+suffix, '回复'+suffix, 'READY_FOR_REVIEW', 'UNAVAILABLE', at, at);
    }
    const replies = render(ctx, dealerId, { account_id: a.id, view: 'replies' });
    assert.ok(replies.includes('回复甲'));
    assert.ok(!replies.includes('回复乙'));
    assert.match(replies, /评论回复<span class="tab-n">1<\/span>/);
    ctx.db.table('xhs_accounts').update(b.id, { removed_at: ctx.clock.iso() });
    const history = render(ctx, dealerId, { account_id: b.id, view: 'todo' });
    assert.ok(history.includes('note-title">范围乙'));
    assert.ok(!history.includes('note-title">范围甲'));
    assert.ok(history.includes('（已归档）'));
    assert.throws(() => render(ctx, dealerId, { account_id: 'missing' }), /所选账号不属于当前门店/);
    const other = ctx.db.table('xhs_accounts').query('dealer_id != ?', [dealerId])[0];
    assert.ok(other);
    assert.throws(() => render(ctx, dealerId, { account_id: other.id }), /所选账号不属于当前门店/);
  });
});


it('returns to the resolved default calendar with account and week preserved', () => {
  const ctx = createTestContext();
  try {
    const fixture = loadDealerFixture(ctx);
    const dealer = dealerIdByKey(fixture, 'hz-bmw');
    const account = accountIdByPlatformId(fixture, 'xhs-hz-official');
    const post = seedPost(ctx, dealer, account, 'PLANNED', '默认日历选题');
    const week = '2026-09-12';
    const html = render(ctx, dealer, { account_id: account, week });
    const match = html.match(new RegExp('href="([^" ]*/content/posts/' + post + '[^" ]*)"'));
    assert.ok(match, 'the default week renders the planned note');
    const detailUrl = new URL(match[1].replaceAll('&amp;', '&'), 'http://localhost');
    assert.equal(detailUrl.searchParams.get('view'), 'week');
    const env = { runtime: { ctx, config: { warnings: [] } }, options: { auth_enabled: true } } as unknown as PageEnv;
    const rc = { query: detailUrl.searchParams, params: { id: post }, req: { headers: {} }, operator: 'op' } as unknown as RequestContext;
    const detail = String(postDetailPage(env, rc).html);
    const back = detail.match(/href="([^" ]+)">返回内容日历/);
    assert.ok(back);
    const backUrl = new URL(back[1].replaceAll('&amp;', '&'), 'http://localhost');
    assert.equal(backUrl.searchParams.get('view'), 'week');
    assert.equal(backUrl.searchParams.get('account_id'), account);
    assert.equal(backUrl.searchParams.get('week'), week);
    const returned = render(ctx, dealer, Object.fromEntries(backUrl.searchParams));
    assert.ok(returned.includes('默认日历选题'));
    assert.match(returned, /class="im-tab is-on"[^>]+>本周计划/);
  } finally { ctx.db.close(); }
});


describe('content account entry preference', () => {
  it('defaults to the first active account and remembers choices separately for each dealer', () => {
    const ctx = createTestContext();
    try {
      const dealer = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
      const [a, b] = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealer }, { orderBy: 'created_at ASC' });
      seedPost(ctx, dealer, a.id, 'IN_REVIEW', '默认账号内容');
      seedPost(ctx, dealer, b.id, 'IN_REVIEW', '记住账号内容');
      const first = render(ctx, dealer);
      assert.match(first, /note-title">默认账号内容/);
      assert.doesNotMatch(first, /note-title">记住账号内容/);
      const chosen = renderReply(ctx, dealer, { account_id: b.id });
      const cookie = String(chosen.headers?.['set-cookie']);
      assert.match(cookie, /Path=\/; HttpOnly; SameSite=Lax; Max-Age=31536000; Secure/);
      const remembered = render(ctx, dealer, {}, cookie.split(';')[0]);
      assert.match(remembered, /note-title">记住账号内容/);
      assert.doesNotMatch(remembered, /note-title">默认账号内容/);
      const other = ctx.db.table('xhs_accounts').query('dealer_id != ?', [dealer])[0];
      const otherReply = renderReply(ctx, other.dealer_id, {}, cookie.split(';')[0]);
      assert.ok(String(otherReply.headers?.['set-cookie']).includes(other.id));
      assert.throws(() => render(ctx, other.dealer_id, { account_id: b.id }, cookie), /所选账号不属于当前门店/);
      const forged = cookie.split('=')[0] + '=' + other.id;
      assert.match(render(ctx, dealer, {}, forged), /note-title">默认账号内容/);
      ctx.db.table('xhs_accounts').update(b.id, { removed_at: ctx.clock.iso() });
      assert.match(render(ctx, dealer, {}, cookie), /note-title">默认账号内容/);
      assert.match(render(ctx, dealer, { account_id: b.id }, cookie), /note-title">记住账号内容/);
      assert.match(render(ctx, dealer, {}, cookie.split('=')[0] + '=missing'), /note-title">默认账号内容/);
      ctx.db.table('xhs_accounts').update(a.id, { status: 'paused' });
      const fallback = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealer }, { orderBy: 'created_at ASC' }).find(x => !x.removed_at && x.status === 'active');
      assert.ok(fallback);
      assert.ok(String(renderReply(ctx, dealer).headers?.['set-cookie']).includes(fallback.id));
    } finally { ctx.db.close(); }
  });

  it('preserves explicit all through remembering, view/week navigation and post detail return', () => {
    const ctx = createTestContext();
    try {
      const dealer = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
      const [a, b] = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealer });
      const post = seedPost(ctx, dealer, a.id, 'IN_REVIEW', '全部甲');
      seedPost(ctx, dealer, b.id, 'IN_REVIEW', '全部乙');
      const singleCookie = String(renderReply(ctx, dealer, { account_id: a.id }).headers?.['set-cookie']).split(';')[0];
      const all = renderReply(ctx, dealer, { account_id: '', view: 'week', week: '2026-09-12' }, singleCookie);
      const html = String(all.html);
      const allCookie = String(all.headers?.['set-cookie']).split(';')[0];
      assert.ok(allCookie.endsWith('=all'));
      assert.match(render(ctx, dealer, {}, allCookie), /note-title">全部乙/);
      const links = [...html.matchAll(/href="([^"]+)"/g)].map(m => new URL(m[1].replaceAll('&amp;', '&'), 'http://localhost'));
      const nextWeek = links.find(u => u.pathname === '/content' && u.searchParams.get('week') === '2026-09-19');
      const todo = links.find(u => u.pathname === '/content' && u.searchParams.get('view') === 'todo');
      const detail = links.find(u => decodeURIComponent(u.pathname) === '/content/posts/' + post);
      for (const link of [nextWeek, todo, detail]) {
        assert.ok(link);
        assert.equal(link.searchParams.get('account_id'), '');
      }
      const env = { runtime: { ctx, config: { warnings: [] } }, options: { auth_enabled: true } } as unknown as PageEnv;
      const rc = { query: detail!.searchParams, params: { id: post }, req: { headers: { cookie: singleCookie } }, operator: 'op' } as unknown as RequestContext;
      const detailHtml = String(postDetailPage(env, rc).html);
      const back = detailHtml.match(/href="([^"]+)">返回内容日历/);
      assert.ok(back);
      const backUrl = new URL(back[1].replaceAll('&amp;', '&'), 'http://localhost');
      assert.equal(backUrl.searchParams.get('account_id'), '');
      assert.equal(backUrl.searchParams.get('view'), 'week');
      assert.equal(backUrl.searchParams.get('week'), '2026-09-12');
      const returned = render(ctx, dealer, Object.fromEntries(backUrl.searchParams), singleCookie);
      assert.match(returned, /note-title">全部甲/);
      assert.match(returned, /note-title">全部乙/);
    } finally { ctx.db.close(); }
  });

  it('keeps empty fleets honest without remembering an implicit all-account choice', () => {
    const ctx = createTestContext();
    try {
      const dealer = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
      ctx.db.run('DELETE FROM xhs_accounts WHERE dealer_id = ?', dealer);
      const reply = renderReply(ctx, dealer);
      assert.match(String(reply.html), /先添加并登录一个小红书账号/);
      assert.equal(reply.headers?.['set-cookie'], undefined);
    } finally { ctx.db.close(); }
  });
});
