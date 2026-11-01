/**
 * 对话: a Xiaohongshu-shaped message inbox. Left column = people, right column = the thread with them, composer at the
 * bottom, exactly where a salesperson expects them after using the app all day.
 *
 * Two things are deliberately NOT like the app, because the platform decides them, not us:
 * - The composer writes what the CUSTOMER said. Xiaohongshu opens no inbox API, so their words arrive by paste; the
 *   box says so in its own label.
 * - Our side of the thread is what we sent (the reviewed first DM) plus AI drafts that are not sent yet. A draft
 *   carries its own review buttons and never pretends to be delivered.
 */
import { replyState, type ReplyState } from './reply-state.ts';
import { DM_MAX_LENGTH, listConversations } from '../../skills/sales/conversation/index.ts';
import type { Reply, RequestContext } from '../http.ts';
import { queryString } from '../http.ts';
import type { AppContext } from '../../app/context.ts';
import { NOTIFICATION_TABS, type ConversationMessage, type LeadStage, type NotificationTab, type XhsAccount } from '../../core/types.ts';
import { localDateKey } from '../../core/time.ts';
import { formatMonthDay } from '../../skills/operations/dealer-brain/shared.ts';
import { ago, appointmentStatusPill, esc, fmtTime, href, leadStagePill, messageStatusPill, pill, roviTag, rovi } from '../render.ts';
import { hint } from '../hint.ts';
import { humanActor } from '../humanize.ts';
import { avatarHtml, slotsKv } from './components.ts';
import { NOTIFICATION_VIEWS, messageViewTabs, newCounts, notificationsPane } from './notifications.ts';
import { dealerTz, noDealerBody, renderPage, resolveDealer, type PageEnv } from './shell.ts';

/** What the customer was asking about — the reply drafts store these as machine codes. */
const INTENT_LABEL: Record<string, string> = {
  price_query: '问价格',
  inventory_query: '问现车',
  finance_query: '问贷款',
  trade_in: '想置换',
  test_drive: '想试驾',
  appointment: '想约到店',
  contact_exchange: '要联系方式',
  complaint: '有不满',
  negotiation: '在还价',
  other: '其他',
};
const intentText = (intents: readonly string[]): string =>
  [...new Set(intents.map((i) => INTENT_LABEL[i]).filter(Boolean))].join('、');

interface Person {
  lead_id: string;
  /** the Xiaohongshu user id: what an inbound message is keyed by */
  platform_user_id: string;
  username: string;
  avatar_url: string | null;
  stage: LeadStage;
  suppressed: boolean;
  account_id: string;
  account: string;
  conversation_id: string | null;
  needs_human: boolean;
  handoff_reason: string | null;
  has_draft: boolean;
  reply_state: ReplyState | null;
  closed: boolean;
  /** last thing said by either side, or the DM we sent while waiting */
  preview: string;
  at: string;
  /** true while the customer has never written back */
  waiting: boolean;
}

interface ThreadEntry {
  at: string;
  side: 'in' | 'out';
  text: string;
  /** an AI reply that nobody has sent yet */
  draft: ConversationMessage | null;
  note: string;
  archived: boolean;
}

// ── data ─────────────────────────────────────────────────────────────────────

/** Everyone this store has a thread with, plus everyone it messaged who has not written back. */
function inboxPeople(ctx: AppContext, dealerId: string): Person[] {
  const convs = listConversations(ctx, { dealer_id: dealerId, limit: 200 });
  const avatars = new Map<string, string | null>();
  for (const row of ctx.db.all<{ id: string; avatar_url: string | null }>('SELECT id, avatar_url FROM leads WHERE dealer_id = ?', dealerId)) {
    avatars.set(row.id, row.avatar_url);
  }
  const people: Person[] = convs.map((x) => ({
    lead_id: x.lead.id,
    platform_user_id: x.lead.platform_user_id,
    username: x.lead.username,
    avatar_url: avatars.get(x.lead.id) ?? null,
    stage: x.lead.stage,
    suppressed: x.lead.suppressed,
    account_id: x.account.id,
    account: x.account.nickname,
    conversation_id: x.conversation.id,
    needs_human: !x.lead.suppressed && x.conversation.needs_human,
    handoff_reason: x.conversation.handoff_reason ?? null,
    has_draft: Boolean(x.pending_draft),
    reply_state: x.pending_draft ? replyState(ctx, x.pending_draft.id) : null,
    closed: x.conversation.status === 'closed',
    preview: x.last_message?.content ?? '',
    at: x.conversation.last_message_at,
    waiting: false,
  }));
  const seen = new Set(people.map((p) => p.lead_id));
  for (const row of awaitingReply(ctx, dealerId)) {
    if (seen.has(row.lead_id)) continue;
    people.push({
      lead_id: row.lead_id,
      platform_user_id: row.platform_user_id,
      username: row.username,
      avatar_url: avatars.get(row.lead_id) ?? null,
      stage: row.stage,
      suppressed: false,
      account_id: row.account_id,
      account: row.account,
      conversation_id: null,
      needs_human: false,
      handoff_reason: null,
      has_draft: false,
      reply_state: null,
      closed: false,
      preview: row.message,
      at: row.sent_at,
      waiting: true,
    });
  }
  // needs-human first, then the most recent activity — the same order the operator would triage by
  return people.sort((a, b) => Number(b.needs_human) - Number(a.needs_human) || b.at.localeCompare(a.at));
}

interface AwaitingRow {
  lead_id: string;
  username: string;
  platform_user_id: string;
  stage: LeadStage;
  account_id: string;
  account: string;
  sent_at: string;
  message: string;
}

/** People the store messaged who have not written back: no thread yet, but they belong in the inbox. */
function awaitingReply(ctx: AppContext, dealerId: string): AwaitingRow[] {
  return ctx.db.all<AwaitingRow>(
    `SELECT l.id AS lead_id, l.username AS username, l.platform_user_id AS platform_user_id, l.stage AS stage,
            o.account_id AS account_id, a.nickname AS account, o.message AS message, MAX(COALESCE(o.sent_at, o.updated_at)) AS sent_at
       FROM outreach o
       JOIN leads l ON l.id = o.lead_id
       JOIN xhs_accounts a ON a.id = o.account_id
      WHERE l.dealer_id = ? AND o.status IN ('SENT', 'SENT_MANUALLY') AND l.suppressed = 0
        AND NOT EXISTS (
          SELECT 1 FROM conversation_messages m JOIN conversations c ON c.id = m.conversation_id
           WHERE c.lead_id = l.id AND m.direction = 'inbound')
      GROUP BY l.id
      ORDER BY sent_at DESC
      LIMIT 100`,
    dealerId,
  );
}

/** The thread with one person: the DMs this store sent, plus everything in the conversation. */
function threadEntries(ctx: AppContext, leadId: string, conversationId: string | null): ThreadEntry[] {
  const entries: ThreadEntry[] = [];
  const sent = ctx.db.all<{ message: string; sent_at: string | null; updated_at: string; kind: string; sent_by: string | null }>(
    `SELECT message, sent_at, updated_at, kind, sent_by FROM outreach
      WHERE lead_id = ? AND status IN ('SENT', 'SENT_MANUALLY') ORDER BY COALESCE(sent_at, updated_at) ASC`,
    leadId,
  );
  for (const o of sent) {
    entries.push({
      at: o.sent_at ?? o.updated_at,
      side: 'out',
      text: o.message,
      draft: null,
      archived: false,
      note: `${o.kind === 'first_touch' ? '首次私信' : '跟进私信'}${o.sent_by ? ` · ${esc(humanActor(o.sent_by))}` : ''}`,
    });
  }
  if (conversationId) {
    for (const m of ctx.db.table('conversation_messages').findMany({ conversation_id: conversationId }, { orderBy: 'created_at ASC' })) {
      entries.push({
        at: m.created_at,
        side: m.direction === 'inbound' ? 'in' : 'out',
        text: m.content,
        draft: m.status === 'draft' ? m : null,
        archived: m.direction === 'outbound' && !['draft', 'sent', 'sent_manually'].includes(m.status),
        note:
          m.direction === 'inbound'
            ? esc(intentText(m.intents ?? []))
            : m.status === 'draft'
              ? 'Rovi 草稿，未发送'
              : `${messageStatusPill(m.status)}${m.sent_by ? ` · ${esc(humanActor(m.sent_by))}` : ''}`,
      });
    }
  }
  return entries.sort((a, b) => a.at.localeCompare(b.at));
}

// ── left column ──────────────────────────────────────────────────────────────

function personRow(p: Person, dealerId: string, openLead: string | null, nowMs: number, needsOnly = false): string {
  const url = p.conversation_id
    ? href(`/conversations/${p.conversation_id}`, { dealer: dealerId, filter: needsOnly ? 'needs_human' : undefined })
    : href('/conversations', { dealer: dealerId, lead: p.lead_id, filter: needsOnly ? 'needs_human' : undefined });
  const state = p.reply_state;
  const label = p.suppressed ? '勿扰 · 已停止联系' : state && state.kind !== 'draft' ? state.title : p.needs_human ? '需要人工' : p.has_draft ? '待审核' : p.waiting ? '等回复' : p.closed ? '已关闭' : '';
  const tone = p.suppressed ? 'quiet' : state?.kind === 'failed' ? 'danger' : p.needs_human || state?.kind === 'uncertain' ? 'attention' : p.has_draft ? 'pending' : 'quiet';
  return `<a class="im-person${p.lead_id === openLead ? ' is-open' : ''}" href="${esc(url)}" ${p.lead_id === openLead ? 'aria-current="page"' : ''} data-conversation-person data-search="${esc(p.username + ' ' + p.account + ' ' + p.preview)}">
  ${avatarHtml(p.username, p.avatar_url)}
  <span class="im-person-body">
    <span class="im-person-top"><span class="im-person-name">${esc(p.username)}</span><time class="im-person-time" datetime="${esc(p.at)}">${esc(ago(p.at, nowMs))}</time></span>
    <span class="im-person-preview">${p.waiting ? '你已发出私信，等待回复' : esc(p.preview || '尚未登记消息')}</span>
    <span class="im-person-foot"><span class="cv-account-name">${esc(p.account)}</span>${label ? `<span class="cv-state is-${tone}">${esc(label)}</span>` : ''}</span>
  </span>
</a>`;
}

function inboxList(people: Person[], dealerId: string, openLead: string | null, needsOnly: boolean, nowMs: number): string {
  const shown = needsOnly ? people.filter(p => p.needs_human) : people;
  const needs = people.filter(p => p.needs_human).length;
  const tab = (label: string, on: boolean, params: Record<string, string | undefined>) =>
    `<a class="im-tab${on ? ' is-on' : ''}" ${on ? 'aria-current="page"' : ''} href="${esc(href('/conversations', { dealer: dealerId, ...params }))}">${label}</a>`;
  return `<div class="im-list">
    <div class="im-list-head"><h2 class="im-list-title">消息 <span>${people.length}</span></h2><a class="cv-new-link" aria-label="登记新客户消息" href="${esc(href('/conversations', { dealer: dealerId, new: '1' }))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></a></div>
    <label class="cv-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg><input type="search" id="conversation-search" placeholder="搜索客户、账号或消息" aria-label="搜索当前会话列表" autocomplete="off"></label>
    <nav class="im-tabs" aria-label="会话筛选">${tab('全部', !needsOnly, {})}${tab(`需要人工 <span>${needs}</span>`, needsOnly, { filter: 'needs_human' })}</nav>
    <div class="im-people" data-scroll-keep>${shown.map(p => personRow(p, dealerId, openLead, nowMs, needsOnly)).join('')}
      ${!shown.length ? `<div class="cv-list-empty"><strong>${needsOnly ? '暂时无需人工处理' : '会话从这里开始'}</strong><p>${needsOnly ? '客户需要销售协助时，会优先显示在这里。' : '发出私信或登记客户消息后，会话会出现在这里。'}</p>${needsOnly ? `<a class="link" href="${esc(href('/conversations', { dealer: dealerId }))}">查看全部会话</a>` : ''}</div>` : ''}
      <div class="cv-list-empty" id="conversation-no-match" hidden><strong>没有匹配的会话</strong><p>试试客户昵称或负责账号。</p><button class="btn btn-ghost btn-sm" type="button" data-conversation-action="clear-search">清除搜索</button></div>
    </div>
    <div class="cv-list-footer"><span data-conversation-count aria-live="polite">${shown.length} 个会话</span><a href="${esc(href('/conversations', { dealer: dealerId, new: '1' }))}">登记客户消息</a></div>
  </div>`;
}

function dayDivider(dateKey: string): string {
  return `<div class="im-day"><span>${esc(formatMonthDay(dateKey))}</span></div>`;
}

function bubble(e: ThreadEntry, p: Person, _accountAvatar: string | null, tz: string): string {
  return `<div class="im-msg is-${e.side}"><div class="im-msg-body"><div class="cv-message-by">${esc(e.side === 'in' ? p.username : p.account)}</div><div class="im-bubble">${esc(e.text)}</div><div class="im-msg-meta"><time datetime="${esc(e.at)}">${esc(fmtTime(e.at, tz))}</time>${e.note ? ` · ${e.note}` : ''}</div></div></div>`;
}

function draftEditor(ctx: AppContext, draft: ConversationMessage, dealerId: string, accountId: string, open: boolean, tz: string): string {
  const state = replyState(ctx, draft.id);
  const locked = state.kind === 'uncertain';
  return `<details class="cv-draft" ${open ? 'open' : ''} data-reply-draft="${esc(draft.id)}" data-reply-state="${state.kind}">
    <summary><span>${locked ? '回复内容 · 待确认' : draft.engine === 'human' ? '回复草稿 · 未发送' : roviTag('Rovi 起草 · 未发送')}</span><span class="cv-state is-${state.kind === 'failed' ? 'danger' : locked ? 'attention' : 'pending'}">${esc(state.title)}</span><time>${esc(fmtTime(draft.created_at, tz))}</time></summary>
    <div class="cv-draft-body">
      ${state.kind !== 'draft' ? `<div class="cv-send-notice is-${state.kind}" role="status"><strong>${esc(state.title)}</strong><p>${esc(state.description)}</p><a href="${esc(href('/accounts', { dealer: dealerId }))}#account-${esc(accountId)}">查看负责账号</a></div>` : '<p class="cv-draft-hint">核对内容后再发出。发送前会重新校验门店资料和账号状态。</p>'}
      <label class="sr-only" for="reply-text-${esc(draft.id)}">回复草稿</label><textarea name="text" id="reply-text-${esc(draft.id)}" required maxlength="${DM_MAX_LENGTH}" ${locked ? 'readonly' : ''}>${esc(draft.content)}</textarea>
      <div class="cv-reply-feedback" role="alert" tabindex="-1" hidden></div>
      <p class="cv-edit-warning" hidden>文字尚未保存，不能登记为已发送。审核会尝试实际发送，请先核对。</p>
      <div class="cv-draft-actions"><button class="btn btn-ghost btn-sm" type="button" data-action="copy" data-target="#reply-text-${esc(draft.id)}">复制文字</button>
        <span class="spacer"></span>
        <button class="btn btn-ghost btn-sm" type="button" data-conversation-action="mark-sent" data-url="/api/messages/${esc(draft.id)}/mark-sent">登记已人工发送</button>
        ${state.canSend ? `<button class="btn btn-primary btn-sm" type="button" data-conversation-action="approve" data-url="/api/messages/${esc(draft.id)}/approve">${state.kind === 'failed' ? '重试发送' : '审核并尝试发送'}</button>` : ''}
      </div>
      <div class="cv-manual-confirm" hidden><p>仅在已用负责账号发出这份原文后登记。此操作不会替你发送消息。</p><div class="row"><button type="button" class="btn btn-ghost btn-sm" data-conversation-action="cancel-manual">取消</button><button type="button" class="btn btn-ink btn-sm" data-conversation-action="confirm-manual" data-url="/api/messages/${esc(draft.id)}/mark-sent">确认已发出原文</button></div></div>
    </div>
  </details>`;
}

function threadPane(ctx: AppContext, p: Person, dealerId: string, tz: string, nowMs: number): string {
  const entries = threadEntries(ctx, p.lead_id, p.conversation_id);
  const drafts = entries.flatMap(e => e.draft ? [e.draft] : []);
  const archived = entries.filter(e => e.archived);
  let day = '';
  const thread = entries.filter(e => !e.draft && !e.archived).map(e => {
    const key = localDateKey(new Date(e.at), tz);
    const divider = key === day ? '' : dayDivider(key); day = key;
    return divider + bubble(e, p, null, tz);
  }).join('');
  const conversation = p.conversation_id ? ctx.db.table('conversations').get(p.conversation_id) : undefined;
  const appointments = ctx.db.table('appointments').findMany({ lead_id: p.lead_id }, { orderBy: 'created_at DESC', limit: 3 });
  const leadUrl = esc(href(`/leads/${p.lead_id}`, { dealer: dealerId }));
  return `<section class="im-main" aria-label="与${esc(p.username)}的对话">
    <header class="im-head"><a class="im-back" href="${esc(href('/conversations', { dealer: dealerId }))}">返回会话</a>${avatarHtml(p.username, p.avatar_url)}<div class="im-head-body"><h2 class="im-head-name">${esc(p.username)} ${leadStagePill(p.stage)} ${p.suppressed ? pill('勿扰', 'red') : ''}</h2><div class="im-head-meta">联系账号：${esc(p.account)} · ${esc(ago(p.at, nowMs))}更新</div></div><a class="btn btn-ghost btn-sm cv-lead-link" href="${leadUrl}">查看线索</a></header>
    ${p.needs_human ? `<div class="im-handoff"><div><strong>需要销售跟进</strong><p>${esc(p.handoff_reason || '这条对话需要人工判断，请查看客户记录后跟进。')}</p></div><a href="${leadUrl}">处理线索 →</a></div>` : ''}
    ${conversation ? `<details class="cv-context"><summary>客户需求<span>需求与预约</span></summary><div class="cv-context-body">${slotsKv(conversation.slots)}${appointments.length ? `<div class="cv-appointments">${appointments.map(a => `<p>${appointmentStatusPill(a.status)} ${esc(a.vehicle_interest)} · ${esc(a.scheduled_for ? fmtTime(a.scheduled_for, tz) : a.time_text ?? '时间待定')}</p>`).join('')}</div>` : ''}<p class="cv-draft-hint">${conversation.ai_turns > 0 ? `已记录 ${conversation.ai_turns} 次回复` : '尚无已发出的 Rovi 回复'} · <a href="${leadUrl}">完整客户资料</a></p></div></details>` : ''}
    <div class="im-thread" data-scroll-bottom tabindex="0" role="region" aria-label="对话记录">${thread || '<div class="cv-thread-empty"><strong>还没有消息记录</strong><p>登记客户原话后，往来记录会保留在这里。</p></div>'}${p.waiting ? '<p class="cv-waiting">私信已发出，等待客户回复。收到回复后，请在下方登记原话。</p>' : ''}</div>
    <div class="cv-workbench"><div class="cv-reply-queue">${!p.suppressed && drafts.length ? `<div class="cv-workbench-title"><span>待处理回复</span><span>${drafts.length} 份草稿</span></div>${drafts.map((d,i) => draftEditor(ctx,d,dealerId,p.account_id,i===drafts.length-1,tz)).join('')}` : ''}${archived.length ? `<details class="cv-retired"><summary>已停止使用的草稿 · ${archived.length} 份</summary><p>以下文字未发送，仅保留记录。</p>${archived.map(e => `<div><time>${esc(fmtTime(e.at, tz))}</time><p>${esc(e.text)}</p></div>`).join('')}</details>` : ''}</div>${composer(ctx, p, drafts.length === 0)}</div>
  </section>`;
}

function inboundConsequence(ctx: AppContext, accountId: string): string {
  return '登记后只生成待审回复，不会自动发送。请核对内容后确认发送。';
}

/** Inbound capture is never presented as an outbound message composer. */
function composer(ctx: AppContext, p: Person, open = false): string {
  if (p.suppressed) return '<div class="cv-blocked"><strong>已停止联系</strong><p>该客户已加入勿扰名单，不再登记或回复消息。</p></div>';
  return `<details class="cv-inbound" ${open ? 'open' : ''}><summary>登记客户新消息<span>从小红书粘贴原话</span></summary>
    <form class="im-compose" data-api="/api/conversations/inbound" data-success="客户消息已登记">
      <input type="hidden" name="account_id" value="${esc(p.account_id)}"><input type="hidden" name="platform_user_id" value="${esc(p.platform_user_id)}"><input type="hidden" name="username" value="${esc(p.username)}">
      <label class="im-compose-label" for="im-say-${esc(p.lead_id)}">客户消息原文</label>
      <textarea id="im-say-${esc(p.lead_id)}" name="content" required maxlength="5000" placeholder="粘贴客户发来的私信内容"></textarea>
      <div class="im-compose-foot"><span>${esc(inboundConsequence(ctx, p.account_id))}</span><button class="btn btn-ink btn-sm" type="submit">登记并处理消息</button></div>
    </form></details>`;
}

function explainPane(dealerId: string, people: Person[], sent: number): string {
  const needs = people.filter(p => p.needs_human);
  const first = needs[0] ?? people[0];
  const start = first ? (first.conversation_id ? href(`/conversations/${first.conversation_id}`,{dealer:dealerId}) : href('/conversations',{dealer:dealerId,lead:first.lead_id})) : '';
  return `<section class="im-main cv-empty"><div class="cv-empty-content">
    ${rovi(people.length ? 'idle' : 'sleeping', { cls: 'rv-cv-pet' })}
    <h2>${people.length ? (needs.length ? '待人工处理的对话' : '选择客户对话') : '暂无客户对话'}</h2>
    <p class="cv-empty-description">${people.length ? (needs.length ? `有 ${needs.length} 条对话需要销售判断。打开记录，了解客户的问题，再决定下一步。` : '选择左侧客户，查看往来记录、审核回复，或登记刚收到的新消息。') : sent === 0 ? '还没有发出过私信。客户主动联系了你，也可以直接在这里登记。' : '已记录已发送的私信，尚未登记客户回复。收到客户消息后，请在这里登记原话。'}</p>
    <div class="cv-empty-actions">${first ? `<a class="btn btn-primary" href="${esc(start)}">${needs.length ? '处理第一条对话' : '打开最近会话'}</a>` : `<a class="btn btn-primary" href="${esc(href('/conversations',{dealer:dealerId,new:'1'}))}">登记客户消息</a>`}<a class="btn btn-ghost" href="${esc(href('/leads',{dealer:dealerId}))}">${people.length ? '查看客户线索' : '查看客户线索'}</a></div>
    <div class="cv-empty-note"><p>客户消息需手动登记，Rovi 按门店回复规则起草回复。回复经平台确认或人工登记后显示为已发送。</p></div>
  </div></section>`;
}

function newPersonPane(ctx: AppContext, accounts: XhsAccount[], dealerId: string): string {
  return `<section class="im-main cv-new-person"><header class="im-head"><a class="im-back" href="${esc(href('/conversations',{dealer:dealerId}))}">返回会话</a><h2 class="im-head-name">新客户主动私信</h2></header>
    <div class="cv-new-body"><h3>把客户的第一句话记下来</h3><p class="cv-empty-description">选择收到私信的账号，粘贴客户主页和消息原文。回复草稿将关联到这个客户。</p>
    ${accounts.length ? `<form class="im-compose im-compose-new" data-api="/api/conversations/inbound" data-success="客户消息已登记">
      <div class="form-grid"><label>收到私信的账号<select name="account_id">${accounts.map(a=>`<option value="${esc(a.id)}" data-inbound-consequence="${esc(inboundConsequence(ctx, a.id))}">${esc(a.nickname)}</option>`).join('')}</select></label><label>客户主页链接${hint('在对方主页点右上角「分享」→「复制链接」，整条粘进来就行；也可以只填链接最后那一段。')}<input type="text" name="platform_user_id" required maxlength="300" placeholder="粘贴他的小红书主页链接"></label><label>客户昵称 <span class="muted">可选</span><input type="text" name="username" maxlength="200" data-optional></label></div>
      <label class="im-compose-label" for="im-say-new">客户说了什么（粘贴原话）</label><textarea id="im-say-new" name="content" required maxlength="5000" placeholder="把对方发来的话原样粘贴"></textarea><div class="im-compose-foot"><span data-inbound-consequence>${esc(inboundConsequence(ctx, accounts[0]!.id))}</span><button class="btn btn-primary" type="submit">登记并处理消息</button></div>
    </form>` : `<div class="cv-blocked"><strong>先添加一个负责账号</strong><p>客户消息需要关联到实际接收私信的小红书账号。</p><a class="btn btn-primary" href="${esc(href('/accounts',{dealer:dealerId}))}#add-account">添加账号</a></div>`}</div>
  </section>`;
}

// ── pages ────────────────────────────────────────────────────────────────────

function inbox(env: PageEnv, rc: RequestContext, openConversationId: string | null): Reply {
  const { ctx } = env.runtime;
  const resolved = resolveDealer(ctx, rc);
  const dealers = resolved.dealers;
  // An opened thread decides the store: a link from another store's lead must not land on the wrong inbox.
  let dealer = resolved.dealer;
  if (openConversationId) {
    const conv = ctx.db.table('conversations').get(openConversationId);
    const lead = conv ? ctx.db.table('leads').get(conv.lead_id) : undefined;
    if (lead) dealer = dealers.find((d) => d.id === lead.dealer_id) ?? dealer;
  }
  if (!dealer) return renderPage(env, rc, { title: '对话', active: 'conversations', dealer: null, dealers, h1: '对话', subtitle: '尚未配置门店', body: noDealerBody() });

  const tz = dealerTz(dealer);
  const nowMs = ctx.clock.now().getTime();
  const viewParam = queryString(rc.query, 'view');
  const view = (NOTIFICATION_TABS as readonly string[]).includes(viewParam ?? '') ? (viewParam as NotificationTab) : null;
  const counts = newCounts(ctx, dealer.id);
  const tabs = messageViewTabs(dealer.id, view ?? 'dm', counts);
  if (view) {
    return renderPage(env, rc, {
      title: `消息 ${NOTIFICATION_VIEWS[view]}`,
      active: 'conversations',
      dealer,
      dealers,
      h1: '对话',
      help: [
        '这里是跟客户的私信，加上小红书「消息」里的三栏通知：谁在我们笔记下留言、谁点赞收藏、谁新关注了我们。',
        '看过之后，小红书 App 里的红点也会跟着消掉。',
        '留言里像要买车的，会自动变成线索；点赞、收藏、关注本身不算线索，要你自己看一眼再「转为线索」。',
      ],
      subtitle: dealer.name,
      body: `<div class="cv cv-notifications">${tabs}${notificationsPane(ctx, dealer, view, nowMs)}</div>
`,
    });
  }
  const people = inboxPeople(ctx, dealer.id);
  const filter = queryString(rc.query, 'filter') ?? (queryString(rc.query, 'needs_human') === '1' ? 'needs_human' : undefined);
  const needsOnly = filter === 'needs_human';
  const wantNew = queryString(rc.query, 'new') === '1';
  const leadParam = queryString(rc.query, 'lead');
  const open = openConversationId
    ? (people.find((p) => p.conversation_id === openConversationId) ?? null)
    : leadParam
      ? (people.find((p) => p.lead_id === leadParam) ?? null)
      : null;

  const accounts = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealer.id, removed_at: null }, { orderBy: 'created_at ASC' });
  const sent = Number(
    ctx.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM outreach o JOIN leads l ON l.id = o.lead_id WHERE l.dealer_id = ? AND o.status IN ('SENT', 'SENT_MANUALLY')`,
      dealer.id,
    )?.n ?? 0,
  );
  const requestedLead = leadParam ? ctx.db.table('leads').get(leadParam) : undefined;
  const missingThread = (openConversationId || leadParam) && !open && !wantNew;
  const right = open ? threadPane(ctx, open, dealer.id, tz, nowMs) : wantNew ? newPersonPane(ctx, accounts, dealer.id) : missingThread
    ? `<section class="im-main cv-empty"><div class="cv-empty-content"><h2>暂时无法打开这条对话</h2><p class="cv-empty-description">当前门店未找到对应的会话记录。客户可能尚未建立对话，请从客户资料确认负责账号和跟进状态。</p><div class="cv-empty-actions">${requestedLead?.dealer_id === dealer.id ? `<a class="btn btn-primary" href="${esc(href(`/leads/${requestedLead.id}`, { dealer: dealer.id }))}">查看客户资料</a>` : ''}<a class="btn btn-ghost" href="${esc(href('/conversations', { dealer: dealer.id }))}">返回全部会话</a></div></div></section>`
    : explainPane(dealer.id, people, sent);
  const body = `<div class="cv">${tabs}<div class="im${open || wantNew || missingThread ? ' has-open' : ''}${!people.length && !wantNew ? ' is-empty' : ''}">${inboxList(people, dealer.id, open?.lead_id ?? null, needsOnly, nowMs)}${right}</div></div>
`;
  return renderPage(env, rc, {
    title: open ? `对话 ${open.username}` : '对话',
    active: 'conversations',
    dealer,
    dealers,
    h1: '对话',
    help: [
      '跟客户的私信都在这里，旁边三栏是小红书「消息」里的留言、点赞收藏和新关注。',
      '系统能替你把私信发出去，但读不到收件箱（小红书只对做过资质审核的客服服务商开放读取）。',
      '所以客户回的话要你贴进来，Rovi 按门店资料和回复规则处理；需要审核的内容会保留为草稿。',
      '还价、投诉、Rovi 来回聊太多次还没定下来的，会标「需要人工」排到最前面。',
    ],
    subtitle: dealer.name,
    body,
  });
}

export function conversationsPage(env: PageEnv, rc: RequestContext): Reply {
  return inbox(env, rc, null);
}

export function conversationDetailPage(env: PageEnv, rc: RequestContext): Reply {
  return inbox(env, rc, rc.params.id);
}
