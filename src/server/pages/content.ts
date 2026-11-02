/** 内容: per-account week calendar, review queue, publishing, content → sales attribution and engagement replies. */
import { ValidationError } from '../../core/errors.ts';
import { addDaysToKey, localDateKey } from '../../core/time.ts';
import type { EngagementReply, Post, PostStatus } from '../../core/types.ts';
import { getContentAttribution } from '../../skills/operations/analytics/index.ts';
import type { Reply, RequestContext } from '../http.ts';
import { queryString } from '../http.ts';
import { parseCookies } from '../auth.ts';
import { hint } from '../hint.ts';
import { scrubInternals } from '../humanize.ts';
import { effectivePublishPolicy } from '../../skills/operations/account-brain/index.ts';
import { ACCOUNT_TYPE, POST_STATUS, cny, dataBody, emptyState, esc, fmtTime, href, pill, postStatusPill, sectionHead, sourceLink, unfinishedBlock, rovi, roviNote } from '../render.ts';
import { resultBox } from './components.ts';
import { vehicleLineup } from '../vehicle-reference-library.ts';
import { dealerTz, latestCapability, noDealerBody, renderPage, resolveDealer, type PageEnv } from './shell.ts';

const PILLAR: Record<string, string> = {
  model_review: '车型评测',
  price_offer: '价格优惠',
  inventory_showcase: '现车展示',
  comparison: '竞品对比',
  buying_guide: '购车攻略',
  finance_explainer: '金融方案',
  customer_story: '车主故事',
  local_life: '本地生活',
  dealer_event: '门店活动',
  ownership_tips: '用车知识',
};

const ENGAGEMENT_STATUS: Record<EngagementReply['status'], [string, 'green' | 'amber' | 'red' | 'neutral']> = {
  DRAFT: ['未发送', 'neutral'],
  BLOCKED: ['已拦下', 'red'],
  READY_FOR_REVIEW: ['待审核', 'amber'],
  APPROVED: ['你已通过·等发出', 'amber'],
  SENT: ['已发出', 'green'],
  SENT_MANUALLY: ['已人工发出', 'green'],
  CANCELLED: ['已取消', 'neutral'],
};

/** 发布规则 a salesperson only needs when something goes wrong: one click away, never on the page. */
const PUBLISH_HELP = [
  '图文笔记至少要有一张图片；想发视频笔记就只放一个视频文件，两者二选一。',
  '只有小红书那边确认发出去了，这里才会写「已发布」——所以不会出现「显示发了其实没发」。',
  '小红书发完不回笔记链接，所以发布后请把链接粘回来，这样才能看到这篇带来了多少客户。',
  '自动发不了的时候，就用对应账号的小红书 App 手动发一次，再回来登记链接。',
];

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAY = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** Workflow runs are AI work: they are handed to Rovi (`data-rovi`), which keeps the primary one on the page with its face. */
function runButton(workflow: string, dealerId: string, label: string, primary = false): string {
  return `<button class="btn ${primary ? 'btn-primary' : 'btn-ghost'} btn-sm" data-rovi="${primary ? 'button' : 'menu'}" data-action="call" data-url="/api/workflows/${esc(workflow)}/run" data-body="${dataBody({ dealer_id: dealerId })}" data-success="任务已启动，可在系统页查看进度">${esc(label)}</button>`;
}

function apiButton(url: string, dealerId: string, label: string, success: string, primary = false): string {
  return `<button class="btn ${primary ? 'btn-ink' : 'btn-ghost'} btn-sm" data-action="call" data-url="${esc(url)}" data-body="${dataBody({ dealer_id: dealerId })}" data-success="${esc(success)}">${esc(label)}</button>`;
}

/** Posts where a person is the blocker: approve it, fix it, or publish it. */
const TODO_STATUSES = ['IN_REVIEW', 'CHANGES_REQUIRED', 'READY_TO_PUBLISH', 'FAILED'] as const satisfies readonly PostStatus[];

const VIEWS = ['week', 'todo', 'published', 'replies'] as const;
type View = (typeof VIEWS)[number];

/** Unlike ordinary filters, an empty account_id is an explicit all-account choice. */
function contentScopeHref(path: string, params: Record<string, string | undefined>): string {
  const url = href(path, params);
  return params.account_id === '' ? `${url}${url.includes('?') ? '&' : '?'}account_id=` : url;
}

/**
 * A note the way Xiaohongshu shows one: a cover tile carrying the cover line, then the title. Before the AI writes,
 * the cover shows the topic, so an empty plan still looks like the note it will become.
 */
function noteCard(p: Post, accountName: string, dealerId: string, extra = '', compact = false, hideDate = false, returnQuery: Record<string, string | undefined> = {}): string {
  // The cover carries the cover line only. Printing the title twice (once inside the cover, once under it) read as
  // a rendering bug, and a note with no cover line has none yet — say that instead of repeating the title.
  const cover = (p.cover_text || p.title || p.topic.split(':').at(-1) || '待创作').trim();
  const image = p.images?.length ? `<img src="/api/posts/${esc(p.id)}/cover" alt="${esc(p.title || '笔记封面')}" loading="lazy">` : '';
  return `<a class="note" href="${esc(contentScopeHref(`/content/posts/${p.id}`, { dealer: dealerId, ...returnQuery }))}">
  <span class="note-cover${cover ? '' : ' is-blank'}">${image || `<span class="note-cover-text">${esc(cover.slice(0, 28))}</span>`}</span>
  <span class="note-body">
    <span class="note-title">${esc(p.title || p.topic.split(':').at(-1) || '待生成正文')}</span>
    <span class="note-meta">${postStatusPill(p.status)}<span class="note-meta-text">${esc(PILLAR[p.pillar] ?? p.pillar)}${compact || hideDate ? '' : ' · ' + esc(p.slot_date.slice(5))}</span></span>
    ${compact ? '' : `<span class="note-meta-text">${esc(accountName)}</span>`}
    ${extra}
  </span>
</a>`;
}

/** The week board: one row per account, one column per day, notes sitting in their slot. */
function weekBoard(posts: Post[], accounts: { id: string; nickname: string; account_type: string }[], days: string[], today: string, dealerId: string, returnQuery: Record<string, string | undefined> = {}): string {
  // Historical posts remain visible after an account is archived.
  const known = new Set(accounts.map(a => a.id));
  accounts = [...accounts, ...[...new Set(posts.map(p => p.account_id))].filter(id => !known.has(id)).map(id => ({ id, nickname: '历史账号', account_type: '历史内容' }))];
  const byCell = new Map<string, Post[]>();
  for (const p of posts) byCell.set(`${p.account_id}|${p.slot_date}`, [...(byCell.get(`${p.account_id}|${p.slot_date}`) ?? []), p]);
  return `<div class="table-wrap content-week-grid"><div class="board">
  <div class="board-head"></div>${days
    .map((d) => `<div class="board-head${d === today ? ' is-today' : ''}">${esc(WEEKDAY[new Date(`${d}T00:00:00Z`).getUTCDay()])}<span class="board-date">${esc(d.slice(5))}</span></div>`)
    .join('')}
  ${accounts
    .map((a) => {
      const week = days.reduce((n, d) => n + (byCell.get(`${a.id}|${d}`)?.length ?? 0), 0);
      return `<div class="board-acct"><span class="board-acct-name">${esc(a.nickname)}</span><span class="note-meta-text">${esc(ACCOUNT_TYPE[a.account_type as keyof typeof ACCOUNT_TYPE] ?? a.account_type)} · 本周 ${esc(week)} 篇</span></div>${days
        .map((d) => {
          const cell = byCell.get(`${a.id}|${d}`) ?? [];
          return `<div class="board-cell${d === today ? ' is-today' : ''}">${cell.length ? cell.map((p) => noteCard(p, a.nickname, dealerId, '', true, false, returnQuery)).join('') : '<span class="board-empty">—</span>'}</div>`;
        })
        .join('')}`;
    })
    .join('')}
</div></div><div class="content-agenda">${days.map(d => {const scheduled = posts.filter(p => p.slot_date === d);return `<section${d === today ? ' class="is-today"' : ''}><h3>${esc(d.slice(5))} · ${esc(WEEKDAY[new Date(`${d}T00:00:00Z`).getUTCDay()])}</h3>${scheduled.length ? scheduled.map(p => noteCard(p, accounts.find(a => a.id === p.account_id)?.nickname || '', dealerId, '', false, true, returnQuery)).join('') : '<p class="small muted">暂无安排</p>'}</section>`;}).join('')}</div>`;
}

function reviewResult(p: Post): string {
  if (!p.review) return '<span class="note-meta-text">尚未核查</span>';
  const ok = (label: string, passed: boolean) => `<span class="note-check${passed ? '' : ' is-bad'}">${passed ? '✓' : '✕'} ${esc(label)}</span>`;
  return `<span class="note-checks">${ok('事实核查', p.review.fact_check.passed)}${ok('合规', p.review.compliance.passed)}</span>`;
}

export function contentPage(env: PageEnv, rc: RequestContext): Reply {
  const { ctx } = env.runtime;
  const { dealer, dealers } = resolveDealer(ctx, rc);
  if (!dealer) return renderPage(env, rc, { title: '内容', active: 'content', dealer: null, dealers, h1: '内容', subtitle: '尚未配置门店', body: noDealerBody() });
  const allAccounts = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealer.id }, { orderBy: 'created_at ASC' });
  const cookieName = `st_content_account_${encodeURIComponent(dealer.id)}`;
  const remembered = parseCookies(rc.req.headers.cookie)[cookieName];
  const activeAccounts = allAccounts.filter(a => !a.removed_at && a.status === 'active');
  const accountId = rc.query.has('account_id')
    ? rc.query.get('account_id')!
    : remembered === 'all' ? '' : allAccounts.find(a => a.id === remembered && !a.removed_at)?.id ?? activeAccounts[0]?.id ?? '';
  const selectedAccount = accountId ? allAccounts.find(a => a.id === accountId) : undefined;
  if (accountId && !selectedAccount) throw new ValidationError('', '所选账号不属于当前门店，请重新选择账号');
  const scope = accountId ? { account_id: accountId } : {};
  const scopeSql = accountId ? ' AND account_id = ?' : '';
  const scopeParams = accountId ? [accountId] : [];
  const returnQuery = { account_id: accountId, view: queryString(rc.query, 'view'), week: queryString(rc.query, 'week', 10) };
  const contentHref = (path: string, params: Record<string, string | undefined>) => contentScopeHref(path, { ...returnQuery, ...params });
  const tz = dealerTz(dealer);
  const today = localDateKey(ctx.clock.now(), tz);
  const weekParam = queryString(rc.query, 'week', 10);
  const start = weekParam && DATE_KEY.test(weekParam) ? weekParam : today;
  const days = Array.from({ length: 7 }, (_, i) => addDaysToKey(start, i));
  const accounts = selectedAccount ? [selectedAccount] : allAccounts.filter(a => !a.removed_at);
  const accountName = new Map(allAccounts.map((a) => [a.id, a.nickname]));
  const weekPosts = ctx.db.table('posts').query('dealer_id = ? AND slot_date >= ? AND slot_date <= ?' + scopeSql, [dealer.id, days[0], days[6], ...scopeParams], { orderBy: 'slot_date ASC, created_at ASC' });
  const countStatuses = (table: 'posts' | 'engagement_replies', statuses: readonly string[]) => Number(ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE dealer_id=?${scopeSql} AND status IN (${statuses.map(()=>'?').join(',')})`, dealer.id, ...scopeParams, ...statuses)?.n ?? 0);
  const todoCount = countStatuses('posts', TODO_STATUSES);
  const replyCount = countStatuses('engagement_replies', ['READY_FOR_REVIEW', 'APPROVED', 'BLOCKED']);
  const pageNumber = (key: string, total: number, size: number) => Math.min(Math.max(1, Math.ceil(total / size)), Math.max(1, Number.parseInt(queryString(rc.query, key) ?? '1', 10) || 1));
  const todoPage = pageNumber('todo_page', todoCount, 60), replyPage = pageNumber('reply_page', replyCount, 50);
  const todo = ctx.db.table('posts').findMany({ dealer_id: dealer.id, ...scope, status: [...TODO_STATUSES] }, { orderBy: 'slot_date ASC, id ASC', limit: 60, offset: (todoPage-1)*60 });
  const replies = ctx.db.table('engagement_replies').findMany({ dealer_id: dealer.id, ...scope, status: ['READY_FOR_REVIEW', 'APPROVED', 'BLOCKED'] }, { orderBy: 'created_at DESC, id DESC', limit: 50, offset: (replyPage-1)*50 });
  const attribution = getContentAttribution(ctx, { dealer_id: dealer.id, ...scope, from: addDaysToKey(today, -90) });
  const lineup = vehicleLineup(ctx, dealer);
  const vehicles = lineup.priced;
  const planned = Number(ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM posts WHERE dealer_id = ?${scopeSql} AND status IN ('PLANNED', 'DRAFTED')`, dealer.id, ...scopeParams)?.n ?? 0);

  const counts = { week: weekPosts.length, todo: todoCount, published: attribution.length, replies: replyCount };
  const wanted = queryString(rc.query, 'view');
  // Land where the work is: an operator opening this page should see what waits for them, not an empty calendar.
  const view: View = (VIEWS as readonly string[]).includes(wanted ?? '') ? (wanted as View) : counts.todo > 0 ? 'todo' : 'week';
  returnQuery.view = view;

  const banner =
    accounts.length === 0
      ? roviNote('我还不知道该替哪个账号写。先添加并登录一个小红书账号，笔记会按账号排期。', { label: '添加账号', href: `${href('/accounts', { dealer: dealer.id })}#add-account` })
      : vehicles === 0
        ? roviNote(lineup.pictured.length ? `${lineup.pictured.slice(0, 2).join('、')}${lineup.pictured.length > 2 ? ' 等车型' : ''}还没填价格和现车，所以笔记里不会写价格、优惠和现车。` : '我还没有你们的车型资料，所以笔记里不会写价格、优惠和现车。', { label: lineup.pictured.length ? '填价格和现车' : '添加车型', href: `${href('/setup', { dealer: dealer.id })}#vehicles` })
        : '';

  // One action, and never the tab the operator is already looking at.
  const primary =
    accounts.length === 0
      ? `<a class="btn btn-primary btn-sm" href="${esc(href('/accounts', { dealer: dealer.id }))}">去账号页</a>`
      : counts.todo > 0 && view !== 'todo'
        ? `<a class="btn btn-primary btn-sm" href="${esc(contentHref('/content', { dealer: dealer.id, view: 'todo' }))}">处理 ${counts.todo} 篇待处理笔记</a>`
        : planned > 0
          ? runButton('content_publishing', dealer.id, '撰写并核查选题（全部账号）', true)
          : runButton('account_planning', dealer.id, '让 Rovi 排下周选题（全部账号）', true);
  const more = `<details class="filters-more"><summary>更多操作</summary><div class="filters-more-row">
  ${runButton('account_planning', dealer.id, '排下周选题（全部账号）')}
  ${runButton('content_publishing', dealer.id, '撰写并核查到期选题（全部账号）')}
  ${apiButton('/api/posts/publish-due', dealer.id, '发布到期笔记（全部账号）', '到期的都处理了；缺图片或要手动发的会单独标出来')}
  ${apiButton('/api/performance/collect', dealer.id, '更新笔记数据（全部账号）', '能读到的点赞、收藏、评论已经更新')}
</div></details>`;

  const tab = (key: View, label: string, n: number) =>
    `<a class="im-tab${view === key ? ' is-on' : ''}" href="${esc(contentHref('/content', { dealer: dealer.id, view: key, week: weekParam || undefined }))}">${esc(label)}${n > 0 ? `<span class="tab-n">${esc(n)}</span>` : ''}</a>`;
  const tabs = `<div class="view-tabs">${tab('week', '本周计划', counts.week)}${tab('todo', '待处理', counts.todo)}${tab('published', '已发布 · 近90天', counts.published)}${tab('replies', '评论回复', counts.replies)}</div>`;

  const listPaging = (view: 'todo' | 'replies', page: number, size: number, total: number, loaded: number) => total ? `<nav class="row content-list-paging" aria-label="${view === 'todo' ? '待处理笔记' : '评论回复'}分页"><span class="small muted">共 ${total} 条，当前显示第 ${(page-1)*size+1}–${(page-1)*size+loaded} 条</span><span class="spacer"></span>${page>1?`<a class="btn btn-ghost btn-sm" href="${esc(contentHref('/content',{dealer:dealer.id,view,[view==='todo'?'todo_page':'reply_page']:String(page-1)}))}">上一页</a>`:''}${page*size<total?`<a class="btn btn-ghost btn-sm" href="${esc(contentHref('/content',{dealer:dealer.id,view,[view==='todo'?'todo_page':'reply_page']:String(page+1)}))}">下一页</a>`:''}</nav>`:'';
  let main = '';
  if (view === 'week') {
    const nav = `<a class="btn btn-ghost btn-sm" href="${esc(contentHref('/content', { dealer: dealer.id, view: 'week', week: addDaysToKey(start, -7) }))}">上一周</a><a class="btn btn-ghost btn-sm" href="${esc(contentHref('/content', { dealer: dealer.id, view: 'week', week: undefined }))}">本周</a><a class="btn btn-ghost btn-sm" href="${esc(contentHref('/content', { dealer: dealer.id, view: 'week', week: addDaysToKey(start, 7) }))}">下一周</a>`;
    main = `${sectionHead(`${days[0]} 至 ${days[6]}`, {
      help: ['一行是一个账号，一列是一天，格子里就是那天要发的笔记。', '同一款车、同一个主题不会在几个账号里重复发，避免几个号看起来像一个号。'],
      right: nav,
    })}
${accounts.length || weekPosts.length ? weekBoard(weekPosts, accounts, days, today, dealer.id, returnQuery) : emptyState('还没有账号，先在「账号」页添加。')}
${accounts.length && counts.week === 0 ? `<p class="st-help content-week-help">这一周还没有排选题。点上面的「让 Rovi 排下周选题」，它会按每个账号的人设和主推车型排出一周不重复的选题。</p>` : ''}`;
  } else if (view === 'todo') {
    main = `${listPaging('todo',todoPage,60,todoCount,todo.length)}${sectionHead('待处理', {
      live: false,
      help: [
        '「事实核查」查这篇里的价格、现车、优惠是不是都能在你填的车型和门店资料里找到。',
        '「合规」查有没有平台不让说的话，比如绝对化用语、承诺收益这类。',
        '两项都打勾，也还要你点一下头才会发。',
      ],
    })}
${
      todo.length
        ? `<div class="note-grid">${todo
            .map((p) =>
              noteCard(
                p,
                accountName.get(p.account_id) ?? '',
                dealer.id,
                `<span class="note-foot">${reviewResult(p)}<span class="btn btn-ghost btn-sm">${p.status === 'IN_REVIEW' ? '查看并审核' : p.status === 'READY_TO_PUBLISH' ? '去发布' : '去处理'}</span></span>`,
                false, false, returnQuery,
              ),
            )
            .join('')}</div>`
        : emptyState('暂无待处理笔记。完成生成与核查后，待审核内容会显示在这里。') + `<a class="btn btn-ghost btn-sm" href="${esc(href('/content/create', {dealer:dealer.id}))}">创作一篇图文</a>`
    }`;
  } else if (view === 'published') {
    const rows = [...attribution].sort((a, b) => b.won - a.won || b.appointments - a.appointments || b.qualified_leads - a.qualified_leads);
    main = `${sectionHead('已发布', {
      note: '近 90 天，按成交排前面',
      help: ['排序看的是成交、到店预约和有效客户，不是点赞收藏。', '哪篇真的带来了人，就排在最前面。'],
    })}
${
      rows.length
        ? `<div class="note-grid">${rows
            .map((r) => {
              const post = ctx.db.table('posts').get(r.post_id);
              const stat = (label: string, value: string) => `<span class="note-stat"><b>${esc(value)}</b>${esc(label)}</span>`;
              const foot = `<span class="note-stats">${stat('线索', String(r.leads))}${stat('预约', String(r.appointments))}${stat('成交', String(r.won))}${r.won_value > 0 ? stat('成交额', cny(r.won_value)) : ''}</span>`;
              return post ? noteCard(post, r.account_nickname, dealer.id, foot, false, false, returnQuery) : '';
            })
            .join('')}</div>`
        : emptyState('还没有已发布的笔记。发布并跑一段时间后，这里按每篇带来的线索、预约和成交排序。') + `<a class="btn btn-ghost btn-sm" href="${esc(contentHref('/content', {dealer:dealer.id,view:'todo'}))}">查看待处理笔记</a>`
    }
<div class="block">${unfinishedBlock('own_note_reconcile')}</div>`;
  } else {
    const replyCap = latestCapability(ctx, 'reply_comments', null);
    const cards = replies.map((r) => {
      const comment = ctx.db.table('public_comments').get(r.public_comment_id);
      const pp = comment ? ctx.db.table('public_posts').get(comment.public_post_id) : undefined;
      const [label, tone] = ENGAGEMENT_STATUS[r.status];
      const editable = r.status === 'READY_FOR_REVIEW' || r.status === 'APPROVED';
      return `<div class="reply-card" id="er-${esc(r.id)}">
  <div class="reply-quote">“${esc(comment?.content ?? '')}”</div>
  <div class="note-meta-text">${esc(comment?.author_nickname ?? '')} 在《${esc(pp?.title ?? '')}》下 ${sourceLink(pp?.url)} · ${pill(label, tone)}</div>
  ${editable ? `<textarea name="message" id="er-text-${esc(r.id)}">${esc(r.message)}</textarea>` : `<div class="reply-text">${esc(r.message)}</div>`}
  ${
    editable
      ? `<div class="row">
    <button class="btn btn-ghost btn-sm" data-action="copy" data-target="#er-text-${esc(r.id)}">复制</button>
    ${r.status === 'READY_FOR_REVIEW' ? `<button class="btn btn-ghost btn-sm" data-action="call" data-url="/api/engagement-replies/${esc(r.id)}/approve" data-form="#er-${esc(r.id)}" data-success="审核已处理，请查看最新状态">通过并安排发布</button>` : ''}
    ${r.status === 'APPROVED' && replyCap?.status === 'AVAILABLE' ? `<button class="btn btn-ghost btn-sm" data-action="call" data-url="/api/engagement-replies/${esc(r.id)}/send" data-success="已提交，以平台确认为准">通过平台回复</button>` : ''}
    <button class="btn btn-ghost btn-sm" data-action="call" data-url="/api/engagement-replies/${esc(r.id)}/mark-sent" data-confirm="确认已在小红书回复？再点一次" data-success="已登记">我已在小红书回复</button>
    <span class="spacer"></span>
    <button class="btn btn-danger btn-sm" data-action="call" data-url="/api/engagement-replies/${esc(r.id)}/cancel" data-body="${dataBody({ reason: '运营取消' })}" data-success="已取消">取消</button>
  </div>`
      : ''
  }
</div>`;
    });
    main = `${listPaging('replies',replyPage,50,replyCount,replies.length)}${sectionHead('评论回复', {
      note: '只回自己笔记下的评论',
      help: ['我们不去陌生人的笔记下面刷评论，只回自家笔记下客户问的问题。', 'Rovi 先写好，你改一改点通过；能自动发的就自动发，不能的你复制去小红书发完回来点一下。'],
      right: `<button class="btn btn-ghost btn-sm" data-rovi="menu" data-action="call" data-url="/api/engagement-replies/draft" data-body="${dataBody({ dealer_id: dealer.id })}" data-success="已起草回复">起草评论回复（全部账号）</button>`,
    })}
${cards.length ? `<div class="reply-list">${cards.join('')}</div>` : emptyState('没有待回复的评论。采集到自家笔记下的新评论后，Rovi 会先起草回复，你审核后发出。') + `<a class="btn btn-ghost btn-sm" href="${esc(contentHref('/content', {dealer:dealer.id,view:'published'}))}">查看已发布笔记</a>`}`;
  }

  // One toolbar: what you are looking at on the left, what you can do on the right.
  const accountFilter = `<form method="get" action="/content" class="row"><input type="hidden" name="dealer" value="${esc(dealer.id)}"><input type="hidden" name="view" value="${esc(view)}">${weekParam ? `<input type="hidden" name="week" value="${esc(weekParam)}">` : ''}<label>账号 <select name="account_id"><option value="">全部账号</option>${[false, true].map(archived => `<optgroup label="${archived ? '历史账号' : '当前账号'}">${allAccounts.filter(a => Boolean(a.removed_at) === archived).map(a => `<option value="${esc(a.id)}"${a.id === accountId ? ' selected' : ''}>${esc(a.nickname)}${archived ? '（已归档）' : ''}</option>`).join('')}</optgroup>`).join('')}</select></label><button class="btn btn-ghost btn-sm" type="submit">查看</button><span>当前范围：${esc(selectedAccount?.nickname ?? '全部账号')}</span></form>`;
  const body = `${accountFilter}<div class="toolbar content-page-controls">${tabs}<span class="spacer"></span><a class="btn btn-ghost btn-sm" href="${esc(href('/content/create', {dealer:dealer.id}))}">创作图文 / 生图</a>${more}${primary}</div>
${banner}
${main}`;
  const reply = renderPage(env, rc, {
    title: '内容',
    active: 'content',
    dealer,
    dealers,
    h1: '内容',
    help: [
      '管理账号的内容计划、草稿审核和发布记录。',
      '已发布还会回来看数据，哪篇带来了客户、哪篇带来了成交，都记在这一页。',
      '核对正文和素材后，选择「审核通过」或「退回重写」。',
    ],
    subtitle: dealer.name,
    body,
  });
  if (accountId || rc.query.has('account_id') || remembered === 'all') reply.headers = { ...reply.headers, 'set-cookie': `${cookieName}=${encodeURIComponent(accountId || 'all')}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${env.options.cookie_secure ? '; Secure' : ''}` };
  return reply;
}

export function postDetailPage(env: PageEnv, rc: RequestContext): Reply {
  const { ctx } = env.runtime;
  const post = ctx.db.table('posts').require(rc.params.id);
  const { dealers } = resolveDealer(ctx, rc);
  const dealer = dealers.find((d) => d.id === post.dealer_id) ?? null;
  const tz = dealerTz(dealer);
  const account = ctx.db.table('xhs_accounts').get(post.account_id);
  const images = post.images ?? [];
  const review = post.review;
  const canGenerate = ['PLANNED', 'CHANGES_REQUIRED', 'DRAFTED'].includes(post.status);
  const canReview = ['DRAFTED', 'CHANGES_REQUIRED'].includes(post.status);
  const canApprove = post.status === 'IN_REVIEW';
  const canPublishManually = ['APPROVED', 'SCHEDULED', 'READY_TO_PUBLISH', 'FAILED'].includes(post.status) || (post.status === 'PUBLISHED' && !post.platform_note_id);
  const publishPolicy = effectivePublishPolicy(ctx, post.account_id).policy;
  const lastPublishEvent = ['FAILED', 'READY_TO_PUBLISH'].includes(post.status)
    ? ctx.db.table('audit_events').findMany({ entity_type: 'post', entity_id: post.id }, { orderBy: 'created_at DESC', limit: 30 }).find(e => ['post.publish_failed', 'post.ready_to_publish'].includes(e.action))
    : undefined;
  const verification = ctx.db.get<{state:string;detail:string}>('SELECT state,detail FROM system_maintenance WHERE key=?', 'publish:' + post.id);
  const verifying = Boolean(lastPublishEvent?.details.outcome_unknown) && verification?.state !== 'human';
  const publishReason = verification?.detail || (typeof lastPublishEvent?.details.reason === 'string' ? scrubInternals(lastPublishEvent.details.reason) : null);
  const accountLink = `<a href="${esc(href('/accounts', { dealer: post.dealer_id }))}#account-${esc(post.account_id)}">查看发布账号</a>`;
  const mediaReady = Boolean(post.video || images.length);
  const plannedAt = post.scheduled_for ? new Date(post.scheduled_for).getTime() : null;
  const planExpired = plannedAt !== null ? plannedAt < ctx.clock.now().getTime() : post.slot_date < localDateKey(ctx.clock.now(), tz);
  const readiness = `<p class="small">自动调度：${env.runtime.config.scheduler?.enabled === true ? '已开启，执行时仍会核验' : env.runtime.config.scheduler?.enabled === false ? '已暂停，不会自动执行排期' : '状态未获取'}。素材：${mediaReady ? post.video ? '已配置视频，发布前会校验可读性' : `${images.length} 张图片，发布前会校验可读性` : '缺少图片或视频，当前不能直接发布'}。${planExpired ? '原计划时间已过；通过审核不表示按旧日期发布，请查看审核后的实际排期。' : post.scheduled_for ? `计划时间：${esc(fmtTime(post.scheduled_for, tz))}。` : '尚无具体发布时间。'}</p>`;
  const nextStep = canApprove
    ? '通过后进入发布安排。到期执行发布时仍会核验账号、素材和发布规则；这不是仅保存审核意见。'
    : canReview ? (publishPolicy === 'AUTO' ? '此账号允许自动发布：核查通过且无需人工复核时，将进入发布安排。' : '核查后进入人工审核；核查未通过的内容需修改。')
    : post.status === 'SCHEDULED' ? `已进入发布安排${post.scheduled_for ? `，计划时间 ${fmtTime(post.scheduled_for, tz)}` : ''}。是否执行取决于调度、账号状态和发布规则。`
    : ['FAILED', 'READY_TO_PUBLISH'].includes(post.status) ? '系统会自动核实不确定的发布结果；需要补充素材或人工确认时会在此说明。'
    : canGenerate ? '先生成正文，再核对素材、事实依据和发布账号。' : null;
  const reviewHtml = review
    ? `<ul class="guards">
  <li><span class="${review.fact_check.passed ? 'g-ok' : 'g-block'}">${review.fact_check.passed ? '✓' : '✕'}</span><span><b>事实核查</b> ${esc(review.fact_check.issues.join('；') || '所有价格/库存/优惠均来自门店数据')}</span></li>
  <li><span class="${review.duplicate_check.passed ? 'g-ok' : 'g-block'}">${review.duplicate_check.passed ? '✓' : '✕'}</span><span><b>重复内容检查</b> 与历史笔记的最高相似度：${esc(Math.round(review.duplicate_check.max_similarity * 100))}%</span></li>
  <li><span class="${review.compliance.passed ? 'g-ok' : 'g-block'}">${review.compliance.passed ? '✓' : '✕'}</span><span><b>合规</b> ${esc(review.compliance.issues.join('；') || '无问题')}</span></li>
</ul><p class="tiny muted">核查于 ${esc(fmtTime(review.reviewed_at, tz))}</p>`
    : '<p class="muted small">尚未核查</p>';
  const body = `<nav class="row"><a class="btn btn-ghost btn-sm" href="${esc(contentScopeHref('/content', { dealer: post.dealer_id, account_id: rc.query.get('account_id') ?? undefined, view: queryString(rc.query, 'view') ?? 'todo', week: queryString(rc.query, 'week', 10) }))}">返回内容日历</a></nav><div class="detail-grid content-review">
  <div class="post-preview panel"><h2 class="panel-title">发布预览 <span class="tiny muted">以小红书最终展示为准</span></h2><div class="post-phone"><div class="post-phone-account">${esc(account?.nickname ?? '')}</div><div data-post-cover="${esc(post.id)}"></div><h2>${esc(post.title || '标题待生成')}</h2><div class="post-preview-body">${esc(post.body || '正文待生成')}</div><p class="small muted">${post.tags.map(t => '#' + esc(t)).join(' ')}</p></div></div>
  <div class="review-controls"><div class="panel stack">
    <h2 class="panel-title">审核与操作</h2><div class="row">${postStatusPill(post.status)} ${pill(PILLAR[post.pillar] ?? post.pillar, 'neutral')} ${post.model ? pill(post.model, 'violet') : ''}<span class="spacer"></span><span class="small muted">${esc(account?.nickname ?? '')} · ${esc(post.slot_date)}</span></div>
    ${readiness}${nextStep ? `<p class="small">${esc(nextStep)}</p>` : ''}${publishReason ? `<p class="notice" role="status">上次发布反馈：${esc(publishReason)}</p>` : ''}<div class="small">${accountLink}</div>
    ${post.fact_refs.length ? `<div class="small muted">引用门店事实：${post.fact_refs.map((f) => esc(f.claim)).join('、')}</div>` : ''}
    <div class="row">
      ${canGenerate ? `<button class="btn btn-ink btn-sm" data-rovi="button" data-action="call" data-url="/api/posts/${esc(post.id)}/generate" data-pending="正在生成文案和配图…" data-success="文案和配图已生成">生成图文</button>` : ''}
      ${canReview ? `<button class="btn btn-ghost btn-sm" data-action="call" data-url="/api/posts/${esc(post.id)}/review" data-pending="正在核查内容…" data-success="核查完成，请查看最新状态">核查事实与合规</button>` : ''}
      ${canApprove ? `<button class="btn btn-primary btn-sm" data-action="call" data-url="/api/posts/${esc(post.id)}/approve" data-success="审核已处理，请查看最新状态">通过并安排发布</button>` : ''}
    </div>
    ${canApprove || canReview ? `<div class="inline-form" id="reject-form"><input type="text" name="reason" placeholder="填写需修改的内容" required><button class="btn btn-danger btn-sm" data-action="call" data-url="/api/posts/${esc(post.id)}/reject" data-form="#reject-form" data-success="已退回">退回修改</button></div>` : ''}
  </div>
  <div class="stack">
    <div class="panel"><h2 class="panel-title">核查结果${hint([
      '「事实核查」看价格、现车、优惠是不是都来自你填的车型和门店资料。',
      '重复内容检查用于比较当前内容与历史笔记的相似度。',
      '「合规」看有没有平台不让说的话。',
    ])}</h2>${reviewHtml}</div>
    <div class="panel stack"><h2 class="panel-title">素材与发布记录${hint(PUBLISH_HELP)}</h2>
      ${!images.length && !post.video && ['DRAFTED','CHANGES_REQUIRED','IN_REVIEW'].includes(post.status) ? `<button class="btn btn-ink btn-sm" data-rovi="button" data-action="call" data-url="/api/posts/${esc(post.id)}/generate-images" data-pending="正在匹配车型素材和生成配图…" data-success="图片已生成，请重新核查图文">补齐这篇配图</button>` : ''}<p class="tiny muted">车型介绍匹配对应年款与角度的素材；出行场景以车型参考图生图。AI 图片会单独标注，图文仍需一起审核。</p><div class="post-media" data-post-media="${esc(post.id)}">
      <p class="small muted">第一张为封面，可调整顺序。${post.video ? '当前已选择视频，发布时使用视频而不带图片。' : '图文笔记至少需要一张图片。'}</p>
      ${!['PUBLISHED', 'REJECTED'].includes(post.status) ? '<div class="post-upload-drop" data-image-drop><label class="btn btn-ghost">选择图片<input data-image-upload type="file" accept="image/png,image/jpeg,image/webp" multiple></label><span>或拖放图片到这里</span><p class="tiny muted">PNG、JPEG、WebP；单张最多 2 MB，最多 18 张。上传即保存，排序与移除需点保存。</p></div>' : ''}
      <div data-visual-progress hidden role="status" aria-live="polite"><progress aria-label="配图进度"></progress><p data-visual-phase class="small"></p></div><div data-media-feedback role="status" aria-live="polite"></div><div class="post-media-grid" data-media-grid></div>
      <form class="stack" data-api="/api/posts/${esc(post.id)}/images" data-success="图片顺序已保存">
        <details><summary>图片链接或文件位置</summary><label>每行一张图片<textarea name="images" data-type="lines" data-media-values>${esc(images.join('\n'))}</textarea></label></details>
        ${!['PUBLISHED', 'REJECTED'].includes(post.status) ? '<button class="btn btn-ghost btn-sm" type="submit">保存图片顺序与移除</button>' : ''}
      </form></div>
      <details><summary>视频素材与高级设置</summary>
      <form class="stack" data-api="/api/posts/${esc(post.id)}/video" data-success="视频已保存"><label>视频${hint('想发视频笔记就在这里填一个视频文件在这台电脑上的位置。填了就按视频笔记发，不再带图片。')}<input type="text" name="video" placeholder="视频文件位置，例如 /Users/you/videos/提车日.mp4" value="${esc(post.video ?? '')}"></label><button class="btn btn-ghost btn-sm" type="submit">保存视频</button></form></details>
      ${canPublishManually ? `<form class="stack" data-api="/api/posts/${esc(post.id)}/mark-published" data-success="已登记发布"><label>已发布笔记链接${hint('在小红书上打开这篇笔记，点分享复制链接，粘到这里。有了链接才能算出它带来了多少客户。')}<input type="url" name="url" placeholder="https://www.xiaohongshu.com/explore/…" required></label><button class="btn btn-primary btn-sm" type="submit">确认已发布并登记链接</button></form>` : ''}
      ${post.platform_note_id ? `<div class="small">已在小红书发出 · ${esc(fmtTime(post.published_at, tz))}</div>` : ''}
      ${!verifying && (post.status === 'READY_TO_PUBLISH' || post.status === 'FAILED') ? `<div class="row"><span class="small muted">补好图片、确认上次没发成功之后，可以再让系统发一次。${hint('系统正在核实的内容不会自动重发。只有确认未发布时才可重新安排。')}</span><button class="btn btn-ghost btn-sm" data-action="call" data-url="/api/posts/${esc(post.id)}/requeue" data-confirm="确认小红书上还没有这篇，再发一次？" data-success="已排队">重新排队发布</button></div>` : ''}
    </div>
    ${post.status === 'PUBLISHED' ? `<div class="panel"><h2 class="panel-title">发布效果${hint('能自动读到的会自动更新；小红书不给浏览量时，以你在这里手填的为准。')}</h2><form class="form-grid" data-api="/api/posts/${esc(post.id)}/metrics" data-success="已记录">
      ${(['views', 'likes', 'collects', 'comments', 'shares'] as const).map((k) => `<label>${esc({ views: '浏览', likes: '点赞', collects: '收藏', comments: '评论', shares: '分享' }[k])}<input type="number" min="0" name="${k}" value="${esc(post.metrics[k])}"></label>`).join('')}
      <button class="btn btn-ghost btn-sm" type="submit">手动记录</button></form>${resultBox}<p class="tiny muted">${post.metrics_updated_at ? `最近更新 ${esc(fmtTime(post.metrics_updated_at, tz))}` : '还没有数据'}</p></div>` : ''}
  </div></div>
</div>`;
  return renderPage(env, rc, {
    title: '内容详情',
    active: 'content',
    dealer,
    dealers,
    h1: esc(post.title || '笔记详情'),
    // `topic` is stored as `<model>:<pillar>:<题目>` — the store only ever sees the 题目 and the Chinese pillar name.
    subtitle: `${account?.nickname ?? ''} · ${POST_STATUS[post.status][0]}`,
    body,
  });
}
