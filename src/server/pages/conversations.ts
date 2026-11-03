import { contactResultsPage, appointmentOutcome } from './contact-results.ts';
import { automaticMessageView } from '../automatic-message-state.ts';
import { conversationContext } from './conversation-context.ts';
import { getTaskLeadResults } from '../lead-task-results.ts';
import { MESSAGE_QUEUE_FILTERS, automaticFollowingLeadIds, messageQueue, messageQueueBucket, type QueuedMessage } from '../message-queue.ts';
import { isRecentCheck } from './connection-state.ts';
import { inboxReadStatus } from './inbox-read-status.ts';
import { DM_SEND_IN_PROGRESS_MARK, DM_SEND_UNKNOWN_MARK } from '../../providers/xhs/dm-send.ts';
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
import { DM_MAX_LENGTH } from '../../skills/sales/conversation/index.ts';
import type { Reply, RequestContext } from '../http.ts';
import { queryString } from '../http.ts';
import type { AppContext } from '../../app/context.ts';
import { NOTIFICATION_TABS, type ConversationMessage, type LeadStage, type NotificationTab, type OutreachStatus, type XhsAccount } from '../../core/types.ts';
import { localDateKey } from '../../core/time.ts';
import { formatMonthDay } from '../../skills/operations/dealer-brain/shared.ts';
import { ago, appointmentStatusPill, esc, fmtTime, href, leadStagePill, messageStatusPill, pill, roviTag, rovi } from '../render.ts';
import { hint } from '../hint.ts';
import { humanActor, humanCapability, scrubInternals } from '../humanize.ts';
import { avatarHtml, slotsKv } from './components.ts';
import { inlineFor } from '../work-queue-inline.ts';
import { NOTIFICATION_VIEWS, messageViewTabs, newCounts, notificationsPane } from './notifications.ts';
import { dealerTz, latestCapability, noDealerBody, renderPage, resolveDealer, type PageEnv } from './shell.ts';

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
  automatic?: boolean;
  phone?: string;
  wechat?: string;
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
  /** a DM Rovi wrote that has not gone out yet: under review, or approved and waiting to be sent */
  outreach: { id: string; status: OutreachStatus; message: string } | null;
  outreach_rows?: NonNullable<Person['outreach']>[];
  queue?: QueuedMessage[];
  /** what the customer wrote in public, for people we have not talked to yet */
  said: string | null;
}

/** Only messages that still need review belong in the review queue. */
const inReview = (p: Person): boolean => Boolean(p.queue?.some(m => m.bucket === 'review'));

interface ThreadEntry {
  id?: string;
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
function inboxPeople(ctx: AppContext, dealerId: string, accountId?: string): Person[] {
  const convs = ctx.db.all<{id:string}>('SELECT c.id FROM conversations c JOIN leads l ON l.id=c.lead_id WHERE l.dealer_id=? AND (? IS NULL OR c.account_id=?)',dealerId,accountId??null,accountId??null).map(({id})=>{
    const conversation=ctx.db.table('conversations').require(id);
    return {conversation,lead:ctx.db.table('leads').require(conversation.lead_id),account:ctx.db.table('xhs_accounts').require(conversation.account_id),last_message:ctx.db.table('conversation_messages').findOne({conversation_id:id},{orderBy:'created_at DESC'}),pending_draft:ctx.db.table('conversation_messages').findOne({conversation_id:id,direction:'outbound',status:'draft'},{orderBy:'created_at DESC'})};
  });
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
    outreach: null,
    said: null,
  }));
  const seen = new Set(people.map((p) => p.lead_id));
  for (const row of awaitingReply(ctx, dealerId, accountId)) {
    if (accountId && row.account_id !== accountId) continue;
    if (seen.has(row.lead_id)) continue;
    seen.add(row.lead_id);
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
      outreach: null,
      said: null,
    });
  }
  // DMs Rovi wrote that have not gone out: the conversation starts with our first message.
  const byLead = new Map(people.map((p) => [p.lead_id, p]));
  for (const row of pendingOutreach(ctx, dealerId)) {
    if (accountId && row.account_id !== accountId) continue;
    const existing = byLead.get(row.lead_id);
    const outreach = { id: row.outreach_id, status: row.status, message: row.message };
    if (existing) {
      existing.outreach ??= outreach;
      (existing.outreach_rows ??= []).push(outreach);
      continue;
    }
    const person: Person = {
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
      preview: row.said ?? row.message,
      at: row.updated_at,
      waiting: false,
      outreach,
      outreach_rows: [outreach],
      said: row.said,
    };
    people.push(person);
    byLead.set(row.lead_id, person);
  }
  const queue = messageQueue(ctx, dealerId).filter(m=>!accountId || m.account_id===accountId);
  for (const person of people) person.queue = queue.filter(m => m.lead_id === person.lead_id && (m.kind === 'outreach' ? byLead.get(m.lead_id) === person : m.conversation_id === person.conversation_id));
  for (const person of people) {
    const contact = ctx.db.table('leads').require(person.lead_id).contact;
    person.phone = contact.phone?.trim(); person.wechat = contact.wechat?.trim();
    person.automatic = Boolean(ctx.automaticMessaging?.enabled);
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

interface PendingOutreachRow {
  outreach_id: string;
  status: OutreachStatus;
  message: string;
  updated_at: string;
  lead_id: string;
  username: string;
  platform_user_id: string;
  stage: LeadStage;
  account_id: string;
  account: string;
  said: string | null;
}

/** All active unsent DMs, so an older actionable message remains reachable. */
function pendingOutreach(ctx: AppContext, dealerId: string): PendingOutreachRow[] {
  return ctx.db.all<PendingOutreachRow>(
    `SELECT o.id AS outreach_id, o.status AS status, o.message AS message, o.updated_at AS updated_at,
            l.id AS lead_id, l.username AS username, l.platform_user_id AS platform_user_id, l.stage AS stage,
            o.account_id AS account_id, a.nickname AS account,
            (SELECT s.content FROM lead_signals s WHERE s.id = l.primary_signal_id) AS said
       FROM outreach o
       JOIN leads l ON l.id = o.lead_id
       JOIN xhs_accounts a ON a.id = o.account_id
      WHERE l.dealer_id = ? AND l.suppressed = 0 AND o.status NOT IN ('CANCELLED', 'SENT', 'SENT_MANUALLY')
      ORDER BY o.updated_at ASC
      `,
    dealerId,
  );
}

/** People the store messaged who have not written back: no thread yet, but they belong in the inbox. */
function awaitingReply(ctx: AppContext, dealerId: string, accountId?: string): AwaitingRow[] {
  return ctx.db.all<AwaitingRow>(
    `SELECT l.id AS lead_id, l.username AS username, l.platform_user_id AS platform_user_id, l.stage AS stage,
            o.account_id AS account_id, a.nickname AS account, o.message AS message, MAX(COALESCE(o.sent_at, o.updated_at)) AS sent_at
       FROM outreach o
       JOIN leads l ON l.id = o.lead_id
       JOIN xhs_accounts a ON a.id = o.account_id
      WHERE l.dealer_id = ? AND (? IS NULL OR o.account_id = ?) AND o.status IN ('SENT', 'SENT_MANUALLY') AND l.suppressed = 0
        AND NOT EXISTS (
          SELECT 1 FROM conversation_messages m JOIN conversations c ON c.id = m.conversation_id
           WHERE c.lead_id = l.id AND c.account_id = o.account_id AND m.direction = 'inbound')
      GROUP BY l.id, o.account_id
      ORDER BY sent_at DESC
      `,
    dealerId, accountId ?? null, accountId ?? null,
  );
}

/** The thread with one person: the DMs this store sent, plus everything in the conversation. */
function threadEntries(ctx: AppContext, leadId: string, conversationId: string | null, accountId: string): ThreadEntry[] {
  const entries: ThreadEntry[] = [];
  const sent = ctx.db.all<{ message: string; sent_at: string | null; updated_at: string; kind: string; sent_by: string | null }>(
    `SELECT message, sent_at, updated_at, kind, sent_by FROM outreach
      WHERE lead_id = ? AND account_id = ? AND status IN ('SENT', 'SENT_MANUALLY') ORDER BY COALESCE(sent_at, updated_at) ASC`,
    leadId, accountId,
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
        id: m.id,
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

export function personUrl(p: Pick<Person, 'conversation_id' | 'lead_id'>, dealerId: string, filter?: string, scope: Record<string, string | undefined> = {}): string {
  return p.conversation_id
    ? href(`/conversations/${p.conversation_id}`, { dealer: dealerId, ...scope, filter })
    : href('/conversations', { dealer: dealerId, ...scope, lead: p.lead_id, filter });
}

function personRow(p: Person, dealerId: string, openLead: string | null, nowMs: number, filter?: string, scope: Record<string, string | undefined> = {}): string {
  const url = personUrl(p, dealerId, filter, scope);
  const state = p.reply_state;
  const automaticLabel = p.automatic ? p.suppressed ? '勿扰 · 已停止联系' : p.closed ? '已关闭' : p.queue?.find(m => m.bucket === 'needs_human')?.automatic?.title || (p.needs_human ? '需要人工跟进' : p.phone || p.wechat ? '已留资' : p.queue?.find(m => m.bucket === 'following')?.automatic?.title || p.queue?.find(m => m.bucket === 'historical')?.automatic?.title || (p.waiting ? '等待客户回复' : p.closed ? '已关闭' : '跟进中')) : '';
  const queueLabel = p.queue?.some(m=>m.bucket==='needs_human') ? '需要人工核对' : p.queue?.some(m=>m.bucket==='review') ? '待审核' : p.queue?.some(m=>m.bucket==='ready') ? '待发送' : p.queue?.some(m=>m.bucket==='failed') ? '发送失败' : '';
  const label = automaticLabel || queueLabel || (p.suppressed ? '勿扰 · 已停止联系' : state && state.kind !== 'draft' ? state.title : p.needs_human ? '需要人工' : p.has_draft ? '回复待审核' : p.outreach?.status === 'READY_FOR_REVIEW' ? '私信待审核' : p.outreach ? '待发送' : p.waiting ? '等回复' : p.closed ? '已关闭' : '');
  const tone = p.suppressed ? 'quiet' : state?.kind === 'failed' ? 'danger' : p.needs_human || state?.kind === 'uncertain' ? 'attention' : p.has_draft || p.outreach ? 'pending' : 'quiet';
  return `<a class="im-person${p.lead_id === openLead ? ' is-open' : ''}" href="${esc(url)}" ${p.lead_id === openLead ? 'aria-current="page"' : ''} data-conversation-person data-search="${esc(p.username + ' ' + p.account + ' ' + p.preview)}">
  ${avatarHtml(p.username, p.avatar_url)}
  <span class="im-person-body">
    <span class="im-person-top"><span class="im-person-name">${esc(p.username)}</span><time class="im-person-time" datetime="${esc(p.at)}">${esc(ago(p.at, nowMs))}</time></span>
    <span class="im-person-preview">${p.waiting && !p.outreach ? '你已发出私信，等待回复' : esc(p.preview || '尚未登记消息')}</span>
    <span class="im-person-foot"><span class="cv-account-name">${esc(p.account)}</span>${p.phone ? '<span class="cv-state is-quiet">已获手机</span>' : ''}${p.wechat ? '<span class="cv-state is-quiet">已获微信</span>' : ''}${label ? `<span class="cv-state is-${tone}">${esc(label)}</span>` : ''}</span>
  </span>
</a>`;
}

function inboxList(people: Person[], dealerId: string, openLead: string | null, filter: string | undefined, nowMs: number, scope: Record<string, string | undefined> = {}, automatic = false): string {
  const needsOnly = filter === 'needs_human';
  const shown = filterPeople(people, filter);
  const tab = (label: string, on: boolean, params: Record<string, string | undefined>) =>
    `<a class="im-tab${on ? ' is-on' : ''}" ${on ? 'aria-current="page"' : ''} href="${esc(href('/conversations', { dealer: dealerId, ...scope, ...params }))}">${label}</a>`;
  const selectable = automatic ? [] : shown.flatMap(p => (p.queue ?? []).filter(m => m.kind === 'outreach' && m.bucket === 'review').map(m => ({ p, m })));
  const batch = selectable.length ? `<details class="cv-batch"><summary>批量审核 · 只审核，不发送</summary><label><input type="checkbox" data-batch-all>选择当前列表（最多50条）</label><span data-batch-count>已选 0 条</span>${selectable.map(({p,m}) => `<label class="cv-batch-item" data-batch-item data-search="${esc(p.username+' '+m.account_name+' '+(m.message ?? ''))}"><input type="checkbox" data-batch-select data-id="${esc(m.id)}" data-version="${esc(m.updated_at)}" data-token="${esc(m.snapshot_token ?? '')}"><span data-batch-description>${esc(p.username)} · ${esc(m.account_name ?? '原负责账号')}<br>${esc(m.message ?? '')}<br>${esc(m.blocked_reason ? '当前有阻断项，请打开客户记录核对' : '执行时重新核验负责账号、勿扰及消息规则')}</span><span data-batch-result></span><a href="${esc(personUrl(p,dealerId,filter,scope))}">打开客户</a></label>`).join('')}<button type="button" class="btn btn-sm" data-batch-preview="approve">批量通过</button><button type="button" class="btn btn-sm" data-batch-preview="reject">批量不发</button><section data-batch-feedback tabindex="-1" role="status" aria-live="polite" hidden></section><button type="button" class="btn btn-primary btn-sm" data-batch-execute hidden>确认审核</button><a href="${esc(href('/conversations',{dealer:dealerId,...scope,filter}))}">刷新列表</a></details>` : '';
  return `<div class="im-list">
    <div class="im-list-head"><h2 class="im-list-title">会话 <span data-conversation-header-count>${shown.length}</span></h2><a class="cv-new-link" aria-label="登记客户消息" href="${esc(href('/conversations', { dealer: dealerId, ...scope, filter, new: '1' }))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></a></div>
    <label class="cv-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg><input type="search" id="conversation-search" placeholder="搜索客户、账号或消息" aria-label="搜索当前会话列表" autocomplete="off"></label>
    <nav class="im-tabs" aria-label="会话筛选">${(automatic ? ['following','contact','needs_human','all'] as const : ['review','ready','sent','failed','needs_human','all'] as const).map(key=>tab(`${({following:'跟进中',contact:'已留资',review:'待审核',ready:'待发送',sent:'已发送',failed:'发送失败',needs_human:'需要人工',all:'全部'})[key]} <span>${filterPeople(people,key).length}</span>`,filter===key,{filter:key})).join('')}</nav>
    ${batch}<div class="im-people" data-scroll-keep>${shown.map(p => personRow(p, dealerId, openLead, nowMs, filter, scope)).join('')}
      ${!shown.length ? `<div class="cv-list-empty"><strong>${filter === 'review' ? '没有等你审核的消息' : needsOnly ? '暂时无需人工处理' : filter === 'contact' ? '暂无已留资客户' : filter === 'following' ? '暂无跟进中的客户' : '会话从这里开始'}</strong><p>${needsOnly ? '客户需要销售协助时，会优先显示在这里。' : '发出私信或登记客户消息后，会话会出现在这里。'}</p>${needsOnly ? `<a class="link" href="${esc(href('/conversations', { dealer: dealerId, ...scope }))}">查看全部会话</a>` : ''}</div>` : ''}
      <div class="cv-list-empty" id="conversation-no-match" hidden><strong>没有匹配的会话</strong><p>试试客户昵称或负责账号。</p><button class="btn btn-ghost btn-sm" type="button" data-conversation-action="clear-search">清除搜索</button></div>
    </div>
    <div class="cv-list-footer"><span data-conversation-count aria-live="polite">${shown.length} 个会话</span><a href="${esc(href('/conversations', { dealer: dealerId, ...scope, filter, new: '1' }))}">登记客户消息</a></div>
  </div>`;
}

/** 待审核: oldest first, the order the operator should clear them in. */
function filterPeople(people: Person[], filter: string | undefined): Person[] {
  if (filter === 'contact') return people.filter(p => p.phone || p.wechat);
  if (filter === 'following') return people.filter(p => automaticFollowingLeadIds(p.queue ?? []).has(p.lead_id));
  if (filter === 'review') return people.filter(inReview).sort((a, b) => a.at.localeCompare(b.at));
  if (filter && filter !== 'all') return people.filter(p => (filter === 'needs_human' && p.needs_human && !p.closed && !p.suppressed) || p.queue?.some(m => m.bucket === filter));
  return people;
}

function dayDivider(dateKey: string): string {
  return `<div class="im-day"><span>${esc(formatMonthDay(dateKey))}</span></div>`;
}

function bubble(e: ThreadEntry, p: Person, _accountAvatar: string | null, tz: string): string {
  return `<div${e.id ? ` id="message-${esc(e.id)}"` : ''} class="im-msg is-${e.side}"><div class="im-msg-body"><div class="cv-message-by">${esc(e.side === 'in' ? p.username : p.account)}</div><div class="im-bubble">${esc(e.text)}</div><div class="im-msg-meta"><time datetime="${esc(e.at)}">${esc(fmtTime(e.at, tz))}</time>${e.note ? ` · ${e.note}` : ''}</div></div></div>`;
}

function draftEditor(ctx: AppContext, draft: ConversationMessage, dealerId: string, accountId: string, open: boolean, tz: string): string {
  const automatic = automaticMessageView(ctx, {kind: 'reply', id: draft.id});
  if (automatic && !automatic.reconcile) return `<details class="cv-draft" ${open ? 'open' : ''} data-automatic-message="${esc(draft.id)}"><summary><span>${esc(automatic.title)}</span><time>${esc(fmtTime(draft.created_at, tz))}</time></summary><div class="cv-draft-body"><p class="cv-draft-hint">${esc(automatic.description)}</p><div class="quote"><p>${esc(draft.content)}</p></div>${automatic.bucket === 'needs_human' || automatic.title.includes('发送能力') ? `<a href="${esc(href('/accounts', {dealer: dealerId}))}#account-${esc(accountId)}">查看负责账号</a>` : ''}</div></details>`;
  const state = replyState(ctx, draft.id);
  const locked = state.kind === 'uncertain';
  return `<details class="cv-draft" ${open ? 'open' : ''} data-reply-draft="${esc(draft.id)}" data-reply-state="${state.kind}" data-reply-submitting="${state.submitting ? 'true' : 'false'}">
    <summary><span>${locked ? '回复内容 · 待确认' : draft.engine === 'human' ? '回复草稿 · 未发送' : roviTag('Rovi 起草 · 未发送')}</span><span class="cv-state is-${state.kind === 'failed' ? 'danger' : locked ? 'attention' : 'pending'}">${esc(state.title)}</span><time>${esc(fmtTime(draft.created_at, tz))}</time></summary>
    <div class="cv-draft-body">
      ${state.kind !== 'draft' ? `<div class="cv-send-notice is-${state.kind}" role="status"><strong>${esc(state.title)}</strong><p>${esc(state.description)}</p><a href="${esc(href('/accounts', { dealer: dealerId }))}#account-${esc(accountId)}">查看负责账号</a></div>` : '<p class="cv-draft-hint">核对内容后再发出。发送前会重新校验门店资料和账号状态。</p>'}
      <label class="sr-only" for="reply-text-${esc(draft.id)}">回复草稿</label><textarea name="text" id="reply-text-${esc(draft.id)}" required maxlength="${DM_MAX_LENGTH}" ${locked ? 'readonly' : ''}>${esc(draft.content)}</textarea>
      <div class="cv-reply-feedback" role="alert" tabindex="-1" hidden></div>
      <p class="cv-edit-warning" hidden>文字尚未保存，不能登记为已发送。请先保存审核，再单独发送。</p>
      <div class="cv-draft-actions">${!locked ? `<button class="btn btn-ghost btn-sm" type="button" data-reply-copy data-action="copy" data-target="#reply-text-${esc(draft.id)}">复制文字</button>
        <a class="btn btn-ghost btn-sm" data-reply-paste href="https://www.xiaohongshu.com/explore" target="_blank" rel="noopener noreferrer">去小红书粘贴</a>` : ''}
        <button class="btn btn-ghost btn-sm" type="button" data-conversation-action="mark-sent" data-url="/api/messages/${esc(draft.id)}/mark-sent" ${state.submitting ? 'disabled' : ''}>我已在小红书发送</button>
        ${state.canSend ? `<button class="btn btn-primary btn-sm" type="button" data-conversation-action="approve" data-url="/api/messages/${esc(draft.id)}/approve">审核通过</button>` : ''}
        ${state.kind === 'manual' ? `<button class="btn btn-primary btn-sm" type="button" data-conversation-action="send" data-url="/api/messages/${esc(draft.id)}/send">${esc(state.sendLabel ?? '发送给客户')}</button>` : ''}
      </div>
      <div class="cv-manual-confirm" hidden><p>仅在已用负责账号发出这份原文后登记。此操作不会替你发送消息。</p><div class="row"><button type="button" class="btn btn-ghost btn-sm" data-conversation-action="cancel-manual">取消</button><button type="button" class="btn btn-ink btn-sm" data-conversation-action="confirm-manual" data-url="/api/messages/${esc(draft.id)}/mark-sent">确认已发出原文</button></div></div>
    </div>
  </details>`;
}

function threadPane(ctx: AppContext, p: Person, dealerId: string, tz: string, nowMs: number, backUrl: string, dmReader: boolean): string {
  const entries = threadEntries(ctx, p.lead_id, p.conversation_id, p.account_id);
  const drafts = entries.flatMap(e => e.draft ? [e.draft] : []);
  const archived = entries.filter(e => e.archived);
  let day = '';
  const thread = entries.filter(e => !e.draft && !e.archived).map(e => {
    const key = localDateKey(new Date(e.at), tz);
    const divider = key === day ? '' : dayDivider(key); day = key;
    return divider + bubble(e, p, null, tz);
  }).join('');
  const readStatus = inboxReadStatus(ctx, p.account_id, tz, p.platform_user_id, dmReader);
  const conversation = p.conversation_id ? ctx.db.table('conversations').get(p.conversation_id) : undefined;
  const appointments = ctx.db.table('appointments').findMany({ lead_id: p.lead_id }, { orderBy: 'created_at DESC', limit: 3 });
  const leadUrl = esc(href(`/leads/${p.lead_id}`, { dealer: dealerId }));
  return `<section class="im-main" aria-label="与${esc(p.username)}的对话">
    <header class="im-head"><a class="im-back" href="${esc(backUrl)}">返回会话</a>${avatarHtml(p.username, p.avatar_url)}<div class="im-head-body"><h2 class="im-head-name">${esc(p.username)} ${p.stage === 'APPOINTMENT' ? pill(appointmentOutcome(ctx, p.lead_id) || '预约意向待确认', 'amber') : leadStagePill(p.stage)} ${p.phone ? pill('已获手机', 'green') : ''} ${p.wechat ? pill('已获微信', 'green') : ''} ${p.suppressed ? pill('勿扰', 'red') : ''}</h2><div class="im-head-meta">联系账号：${esc(p.account)} · ${esc(ago(p.at, nowMs))}更新</div></div><a class="btn btn-ghost btn-sm cv-lead-link" href="${leadUrl}">查看线索</a></header>
    ${p.needs_human ? `<div class="im-handoff"><div><strong>需要销售跟进</strong><p>${esc(scrubInternals(p.handoff_reason) || '这条对话需要人工判断，请查看客户记录后跟进。')}</p></div><a href="${leadUrl}">处理线索 →</a></div>` : ''}
    ${conversation ? conversationContext(ctx, conversation.id, dealerId, tz) : ''}
    ${conversation ? `<details class="cv-context"><summary>客户需求<span>需求与预约</span></summary><div class="cv-context-body">${slotsKv(conversation.slots)}${appointments.length ? `<div class="cv-appointments">${appointments.map(a => `<p>${appointmentStatusPill(a.status)} ${esc(a.vehicle_interest)} · ${esc(a.scheduled_for ? fmtTime(a.scheduled_for, tz) : a.time_text ?? '时间待定')}</p>`).join('')}</div>` : ''}<p class="cv-draft-hint">${conversation.ai_turns > 0 ? `已记录 ${conversation.ai_turns} 次回复` : '尚无已发出的 Rovi 回复'} · <a href="${leadUrl}">完整客户资料</a></p></div></details>` : ''}
    ${readStatus ? `<details class="cv-context"><summary>私信读取<span>该客户</span></summary><div class="cv-context-body">${readStatus}</div></details>` : ''}
    <div class="im-thread" data-scroll-bottom tabindex="0" role="region" aria-label="对话记录">${thread || (p.said ? `<div class="im-msg is-in"><div class="im-msg-body"><div class="cv-message-by">${esc(p.username)} · 在小红书公开留言</div><div class="im-bubble">${esc(p.said)}</div></div></div>` : '<div class="cv-thread-empty"><strong>还没有消息记录</strong><p>登记客户原话后，往来记录会保留在这里。</p></div>')}${p.waiting ? '<p class="cv-waiting">私信已发出，等待客户回复。收到回复后，请在下方登记原话。</p>' : ''}</div>
    <div class="cv-workbench">${!p.suppressed ? (p.outreach_rows ?? (p.outreach ? [p.outreach] : [])).map(o=>outreachEditor(ctx, {...p,outreach:o})).join('') : ''}<div class="cv-reply-queue">${!p.suppressed && drafts.length ? `<div class="cv-workbench-title"><span>${ctx.automaticMessaging?.enabled ? '回复跟进状态' : '待处理回复'}</span><span>${drafts.length} 份草稿</span></div>${drafts.map((d,i) => draftEditor(ctx,d,dealerId,p.account_id,i===drafts.length-1,tz)).join('')}` : ''}${archived.length ? `<details class="cv-retired"><summary>已停止使用的草稿 · ${archived.length} 份</summary><p>以下文字未发送，仅保留记录。</p>${archived.map(e => `<div><time>${esc(fmtTime(e.at, tz))}</time><p>${esc(e.text)}</p></div>`).join('')}</details>` : ''}</div>${composer(ctx, p, drafts.length === 0 && !p.outreach)}</div>
  </section>`;
}

/**
 * Rovi's unsent DM to this person, with the one action that moves it on: 通过并复制 while under review; 确认发送 (only
 * with a recently confirmed send capability) or 复制 once approved. Every action is the outreach's own guarded API.
 */
function outreachEditor(ctx: AppContext, p: Person): string {
  const o = p.outreach!;
  const current = ctx.db.table('outreach').get(o.id);
  const sender = current ? ctx.db.table('xhs_accounts').get(current.account_id)?.nickname ?? '负责账号' : '负责账号';
  if (current?.blocked_reason?.includes(DM_SEND_UNKNOWN_MARK)) {
    const inProgress = current.blocked_reason === DM_SEND_IN_PROGRESS_MARK;
    return `<section class="cv-outreach" data-outreach="${esc(o.id)}" aria-label="给${esc(p.username)}的私信">
      <div class="cv-outreach-head">${roviTag(inProgress ? '正在提交，等待结果' : '发送结果待核实，勿重发')}</div>
      <div class="quote"><p>${esc(o.message)}</p></div>
      <div class="banner banner-amber">${inProgress ? '请等待发送结果，不要另发一条。若长时间没有变化，请联系管理员核实发送过程。' : '先到小红书核实这条私信是否已发出，勿重发。确认已发出才人工登记；确认未发出才取消，无法确定时保留待核实。'}</div>
      <div class="cv-reply-feedback" role="alert" tabindex="-1" hidden></div>
      ${inProgress ? '' : `<div class="cv-draft-actions"><button class="btn btn-ghost btn-sm" type="button" data-outreach-action="mark-sent" data-url="/api/outreach/${esc(o.id)}/mark-sent" data-confirm="确认已核实这条私信由「${esc(sender)}」在小红书发出？再点一次">我已在小红书发送</button><button class="btn btn-ghost btn-sm" type="button" data-outreach-action="cancel" data-url="/api/outreach/${esc(o.id)}/cancel" data-confirm="确认已核实这条私信未发出，才取消？再点一次">核实未发出，取消</button></div>`}
    </section>`;
  }
  const automatic = automaticMessageView(ctx, {kind: 'outreach', id: o.id});
  if (automatic) return `<section class="cv-outreach" data-automatic-message="${esc(o.id)}" aria-label="给${esc(p.username)}的私信"><div class="cv-outreach-head">${roviTag(automatic.title)}<span>由「${esc(sender)}」跟进</span></div><p class="cv-draft-hint">${esc(automatic.description)}</p><div class="quote"><p>${esc(o.message)}</p></div>${automatic.bucket === 'needs_human' || automatic.title.includes('发送能力') ? `<a href="${esc(href('/leads/'+p.lead_id,{dealer:ctx.db.table('leads').get(p.lead_id)?.dealer_id}))}">查看客户与负责账号</a>` : ''}</section>`;
  const bucket = messageQueueBucket(o.status, false);
  if (bucket !== 'review' && bucket !== 'ready') return `<section class="cv-outreach"><strong>${bucket === 'failed' ? '发送失败' : '私信已阻断'}</strong><div class="quote"><p>${esc(o.message)}</p></div><a href="${esc(href('/leads/'+p.lead_id,{dealer:ctx.db.table('leads').get(p.lead_id)?.dealer_id}))}#outreach">查看并处理私信</a></section>`;
  const info = inlineFor(ctx, 'outreach', o.id);
  const canSend = info?.kind === 'outreach' && info.can_send;
  const review = bucket === 'review';
  const cap = latestCapability(ctx, 'send_messages', current?.account_id ?? p.account_id);
  const sendNotice = !cap ? '发送能力待检测' : !isRecentCheck(cap.checked_at,ctx.clock.now().getTime()) ? '发送能力待检测 · 上次发送检测已过期' : cap.status === 'UNAVAILABLE' ? '需在小红书手动发送' : cap.status === 'AVAILABLE' ? '' : humanCapability('send_messages',cap.status,cap.reason);
  const primary = review
    ? `<button class="btn btn-primary btn-sm" type="button" data-outreach-action="approve" data-url="/api/outreach/${esc(o.id)}/approve">通过并复制</button>`
    : canSend
      ? `<button class="btn btn-primary btn-sm" type="button" data-outreach-action="send" data-url="/api/outreach/${esc(o.id)}/send" data-confirm="确认发给客户？再点一次">确认发送</button>`
      : `<button class="btn btn-primary btn-sm" type="button" data-outreach-action="copy">复制私信</button>`;
  return `<section class="cv-outreach" data-outreach="${esc(o.id)}" aria-label="给${esc(p.username)}的私信">
    <div class="cv-outreach-head">${roviTag(review ? 'Rovi 起草 · 待审核' : 'Rovi 起草 · 已通过，待发送')}<span>由「${esc(sender)}」发送</span></div>
    ${!review && sendNotice ? `<p class="cv-draft-hint">${sendNotice}</p>` : ''}
    <label class="sr-only" for="outreach-text-${esc(o.id)}">私信内容</label><textarea id="outreach-text-${esc(o.id)}" maxlength="${DM_MAX_LENGTH}" ${review ? '' : 'readonly'}>${esc(o.message)}</textarea>
    <div class="cv-reply-feedback" role="alert" tabindex="-1" hidden></div>
    <div class="cv-draft-actions">${!review && canSend ? '<button class="btn btn-ghost btn-sm" type="button" data-outreach-action="copy">复制私信</button>' : ''}${primary}${!review ? '<a class="btn btn-ghost btn-sm" href="https://www.xiaohongshu.com/explore" target="_blank" rel="noopener noreferrer">去小红书粘贴</a>' : ''}<button class="btn btn-ghost btn-sm cv-quiet" type="button" data-outreach-action="cancel" data-url="/api/outreach/${esc(o.id)}/cancel" data-confirm="确认不发了？再点一次">不发了</button><span class="spacer"></span><button class="btn btn-ghost btn-sm" type="button" data-outreach-action="mark-sent" data-url="/api/outreach/${esc(o.id)}/mark-sent" data-confirm="确认已由「${esc(sender)}」发出？再点一次">我已在小红书发送</button></div>
  </section>`;
}

function inboundConsequence(ctx: AppContext, accountId: string): string {
  if (ctx.automaticMessaging?.enabled) return '登记后将按门店规则自动跟进；资料不足、需要人工或发送结果未知时会暂停并提示。';
  return '登记后只生成待审回复，不会自动发送。请核对内容后确认发送。';
}

/** Inbound capture is never presented as an outbound message composer. */
function composer(ctx: AppContext, p: Person, open = false): string {
  if (p.suppressed) return '<div class="cv-blocked"><strong>已停止联系</strong><p>该客户已加入勿扰名单，不再登记或回复消息。</p></div>';
  return `<details class="cv-inbound" ${open ? 'open' : ''}><summary>登记客户消息<span>从小红书粘贴原话</span></summary>
    <form class="im-compose" data-api="/api/conversations/inbound" data-success="客户消息已登记">
      <input type="hidden" name="account_id" value="${esc(p.account_id)}"><input type="hidden" name="platform_user_id" value="${esc(p.platform_user_id)}"><input type="hidden" name="username" value="${esc(p.username)}">
      <label class="im-compose-label" for="im-say-${esc(p.lead_id)}">客户消息原文</label>
      <textarea id="im-say-${esc(p.lead_id)}" name="content" required maxlength="5000" placeholder="粘贴客户发来的私信内容"></textarea>
      <div class="im-compose-foot"><span>${esc(inboundConsequence(ctx, p.account_id))}</span><button class="btn btn-ink btn-sm" type="submit">登记客户消息</button></div>
    </form></details>`;
}

function explainPane(dealerId: string, people: Person[], sent: number, scope: Record<string,string|undefined> = {}, filter = 'all', automatic = false): string {
  const needs = people.filter(p => p.needs_human);
  const first = needs[0] ?? people[0];
  const start = first ? personUrl(first,dealerId,filter,scope) : '';
  const filteredEmpty = filter !== 'all' && !people.length;
  return `<section class="im-main cv-empty"><div class="cv-empty-content">
    ${rovi(people.length ? 'idle' : 'sleeping', { cls: 'rv-cv-pet' })}
    <h2>${filteredEmpty ? '当前筛选暂无会话' : people.length ? (needs.length ? '待人工处理的对话' : '选择客户对话') : '暂无客户对话'}</h2>
    <p class="cv-empty-description">${filteredEmpty ? '当前队列没有符合条件的会话，可从左侧切换队列。' : people.length ? (needs.length ? `有 ${needs.length} 条对话需要销售判断。打开记录，了解客户的问题，再决定下一步。` : automatic ? '选择左侧客户，查看跟进状态、实际留资和往来记录。' : '选择左侧客户，查看往来记录、审核回复，或登记刚收到的新消息。') : sent === 0 ? '还没有发出过私信。客户主动联系了你，也可以直接在这里登记。' : '已记录已发送的私信，尚未登记客户回复。收到客户消息后，请在这里登记原话。'}</p>
    <div class="cv-empty-actions">${first ? `<a class="btn btn-primary" href="${esc(start)}">${needs.length ? '处理第一条对话' : '打开最近会话'}</a>` : `<a class="btn btn-primary" href="${esc(href('/conversations',{dealer:dealerId,...scope,filter,new:'1'}))}">登记客户消息</a>`}<a class="btn btn-ghost" href="${esc(href('/leads',{dealer:dealerId}))}">${people.length ? '查看客户线索' : '查看客户线索'}</a></div>
    <div class="cv-empty-note"><p>${automatic ? '自动跟进只处理启用后的新消息。未发出的历史记录不会自动补发；已留资仅统计实际保存的手机或微信。收件与发送能力以负责账号当前状态为准。' : '客户消息需手动登记，Rovi 按门店回复规则起草回复。回复经平台确认或人工登记后显示为已发送。'}</p></div>
  </div></section>`;
}

function newPersonPane(ctx: AppContext, accounts: XhsAccount[], dealerId: string, scope: Record<string,string|undefined> = {}, filter = 'all'): string {
  return `<section class="im-main cv-new-person"><header class="im-head"><a class="im-back" href="${esc(href('/conversations',{dealer:dealerId,...scope,filter}))}">返回会话</a><h2 class="im-head-name">新客户主动私信</h2></header>
    <div class="cv-new-body"><h3>把客户的第一句话记下来</h3><p class="cv-empty-description">选择收到私信的账号，粘贴客户主页和消息原文。回复草稿将关联到这个客户。</p>
    ${accounts.length ? `<form class="im-compose im-compose-new" data-api="/api/conversations/inbound" data-success="客户消息已登记">
      <div class="form-grid"><label>收到私信的账号<select name="account_id">${accounts.map(a=>`<option value="${esc(a.id)}" data-inbound-consequence="${esc(inboundConsequence(ctx, a.id))}">${esc(a.nickname)}</option>`).join('')}</select></label><label>客户主页链接${hint('在对方主页点右上角「分享」→「复制链接」，整条粘进来就行；也可以只填链接最后那一段。')}<input type="text" name="platform_user_id" required maxlength="300" placeholder="粘贴他的小红书主页链接"></label><label>客户昵称 <span class="muted">选填</span><input type="text" name="username" maxlength="200" data-optional></label></div>
      <label class="im-compose-label" for="im-say-new">客户说了什么（粘贴原话）</label><textarea id="im-say-new" name="content" required maxlength="5000" placeholder="把对方发来的话原样粘贴"></textarea><div class="im-compose-foot"><span data-inbound-consequence>${esc(inboundConsequence(ctx, accounts[0]!.id))}</span><button class="btn btn-primary" type="submit">登记客户消息</button></div>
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
  const requestedView = queryString(rc.query, 'view');
  const viewParam = requestedView === 'comments' ? 'mentions' : requestedView;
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
  if (ctx.automaticMessaging?.enabled && rc.query.get('record') !== '1' && rc.query.get('new') !== '1') return contactResultsPage(env, rc, dealer, dealers);

  const scope = {account_id:queryString(rc.query,'account_id'),workflow_run_id:queryString(rc.query,'workflow_run_id')};
  const account = scope.account_id ? ctx.db.table('xhs_accounts').get(scope.account_id) : null;
  const run = scope.workflow_run_id ? ctx.db.table('workflow_runs').get(scope.workflow_run_id) : null;
  const invalidScope = (scope.account_id && account?.dealer_id !== dealer.id) || (scope.workflow_run_id && run?.dealer_id !== dealer.id);
  const taskLeads = scope.workflow_run_id && !invalidScope ? new Set(getTaskLeadResults(ctx,dealer.id,scope.workflow_run_id).lead_ids) : null;
  const people = invalidScope ? [] : inboxPeople(ctx, dealer.id, scope.account_id).filter(p=>(!scope.account_id || p.account_id===scope.account_id || p.queue?.some(m=>m.account_id===scope.account_id)) && (!taskLeads || taskLeads.has(p.lead_id)));
  if (scope.account_id) for (const p of people) { p.queue=p.queue?.filter(m=>m.account_id===scope.account_id); p.outreach_rows=p.outreach_rows?.filter(o=>ctx.db.table('outreach').get(o.id)?.account_id===scope.account_id); }

  const wantNew = queryString(rc.query, 'new') === '1';
  // 返回会话 on a phone asks for the list itself, so 待审核 must not reopen its first person.
  const wantList = queryString(rc.query, 'list') === '1';
  const leadParam = queryString(rc.query, 'lead');
  const reviewList = filterPeople(people, 'review');
  // Land where the work is: with nothing asked for, open on 待审核 while anything waits there.
  const filterParam = queryString(rc.query, 'filter') ?? (queryString(rc.query, 'needs_human') === '1' ? 'needs_human' : undefined);
  if (filterParam && !(MESSAGE_QUEUE_FILTERS as readonly string[]).includes(filterParam)) return renderPage(env,rc,{title:'对话',active:'conversations',dealer,dealers,h1:'对话',subtitle:dealer.name,body:'<p role=alert>会话筛选无效，请重新选择筛选条件。</p>'});
  const automatic = Boolean(ctx.automaticMessaging?.enabled);
  const filter = filterParam && (MESSAGE_QUEUE_FILTERS as readonly string[]).includes(filterParam)
    ? filterParam
    : automatic ? 'following' : reviewList.length && !openConversationId && !leadParam && !wantNew ? 'review' : 'all';
  const open = openConversationId
    ? (people.find((p) => p.conversation_id === openConversationId) ?? null)
    : leadParam
      ? (people.find((p) => p.lead_id === leadParam) ?? null)
      : filter === 'review' && !wantNew && !wantList
        ? (reviewList[0] ?? null)
        : null;
  // In 待审核, finishing one person opens the next (or the previous one when this was the last).
  const at = open && filter === 'review' ? reviewList.findIndex((p) => p.lead_id === open.lead_id) : -1;
  const following = at >= 0 ? (reviewList[at + 1] ?? reviewList[at - 1] ?? null) : null;
  const moreInCurrent = (open?.queue?.filter(m=>m.bucket==='review').length ?? 0) > 1;
  const nextUrl = at >= 0 && moreInCurrent ? personUrl(open!,dealer.id,'review',scope) : at >= 0 ? (following ? personUrl(following, dealer.id, 'review', scope) : href('/conversations', { dealer: dealer.id, ...scope, filter: 'review' })) : '';

  const accounts = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealer.id, removed_at: null }, { orderBy: 'created_at ASC' });
  const sent = Number(
    ctx.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM outreach o JOIN leads l ON l.id = o.lead_id WHERE l.dealer_id = ? AND o.status IN ('SENT', 'SENT_MANUALLY')`,
      dealer.id,
    )?.n ?? 0,
  );
  const requestedLead = leadParam ? ctx.db.table('leads').get(leadParam) : undefined;
  const missingThread = (openConversationId || leadParam) && !open && !wantNew;
  const xhsConfig = env.runtime.config.xhs;
  const dmReader = xhsConfig?.kind === 'mcp' && Boolean(xhsConfig.mcp.dm_reader);
  const right = open ? threadPane(ctx, open, dealer.id, tz, nowMs, href('/conversations', { dealer: dealer.id, ...scope, filter, list: '1' }), dmReader) : wantNew ? newPersonPane(ctx, accounts.filter(a=>!scope.account_id || a.id===scope.account_id), dealer.id, scope, filter) : missingThread
    ? `<section class="im-main cv-empty"><div class="cv-empty-content"><h2>暂时无法打开这条对话</h2><p class="cv-empty-description">当前门店未找到对应的会话记录。客户可能尚未建立对话，请从客户资料确认负责账号和跟进状态。</p><div class="cv-empty-actions">${requestedLead?.dealer_id === dealer.id ? `<a class="btn btn-primary" href="${esc(href(`/leads/${requestedLead.id}`, { dealer: dealer.id }))}">查看客户资料</a>` : ''}<a class="btn btn-ghost" href="${esc(href('/conversations', { dealer: dealer.id, ...scope, filter }))}">返回筛选会话</a></div></div></section>`
    : explainPane(dealer.id, filterPeople(people,filter), sent, scope, filter, automatic);
  const reviewPosition = at >= 0 ? `<div class="cv-review-position"><span>第 ${at + 1}/${reviewList.length} 个待审核会话</span>${following ? `<a href="${esc(personUrl(following!,dealer.id,'review',scope))}">下一位</a>` : ''}</div>` : '';
  const body = `<div class="cv" data-dealer="${esc(dealer.id)}"${nextUrl ? ` data-next="${esc(nextUrl)}" data-review="1"` : ''}>${tabs}${invalidScope ? '<p role="alert">所选账号或任务不可用于当前门店，请重新选择范围。</p>' : ''}<div class="im${open || wantNew || missingThread ? ' has-open' : ''}${!people.length && !wantNew ? ' is-empty' : ''}">${inboxList(people, dealer.id, open?.lead_id ?? null, filter, nowMs, scope, automatic)}${reviewPosition ? right.replace('<header class="im-head">', reviewPosition+'<header class="im-head">') : right}</div></div>
`;
  return renderPage(env, rc, {
    title: open ? `对话 ${open.username}` : '对话',
    active: 'conversations',
    dealer,
    dealers,
    h1: '对话',
    help: automatic ? [
      '新客户消息按门店规则自动跟进。跟进中显示等待、未提交或实际发送状态；历史未发送记录不会自动补发。',
      '已留资只表示客户记录中实际保存了手机或微信，不以意向分或销售阶段代替。',
      '需要人工保留缺资料、投诉、议价与发送结果待核实等例外。收件和发送以负责账号的当前能力为准。',
    ] : [
      '这里可以查看客户私信，旁边三栏是小红书「消息」里的留言、点赞收藏和新关注。',
      dmReader ? '系统登录后会从会话列表查找新客户。列表覆盖有限，陌生人文件夹尚未核查。打开会话可查看该客户的读取记录。' : '能否通过系统发送取决于负责账号的最新检测；发送确认与收取新回复是两项独立能力。',
      (dmReader ? '你也可以登记客户原话。' : '客户回的话要你贴进来。') + 'Rovi 按门店资料和回复规则处理；需要审核的内容会保留为草稿。',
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
