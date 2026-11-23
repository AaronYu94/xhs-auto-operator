import { hasSalesAuthorization } from '../../operator/account-duties.ts';
import type { AppContext } from '../../app/context.ts';
import type { Banner } from '../render.ts';
import type { Dealer } from '../../core/types.ts';
import type { RequestContext, Reply } from '../http.ts';
import { inboxPollHealth, inboxPollHoldReason } from '../../skills/sales/conversation/inbox-health.ts';
import { contactDelivery } from '../../skills/operations/crm/contact-delivery.ts';
import { leadOrigins } from '../lead-origins.ts';
import { getTaskLeadResults } from '../lead-task-results.ts';
import { messageQueue, automaticFollowingLeadIds } from '../message-queue.ts';
import { esc, href, fmtTime } from '../render.ts';
import { scrubInternals } from '../humanize.ts';
import { renderPage, dealerTz, type PageEnv } from './shell.ts';

/** Stage APPOINTMENT includes proposals: only confirmed appointment evidence means 已预约. */
export function appointmentOutcome(ctx: AppContext, leadId: string): string {
  const rows = ctx.db.table('appointments').findMany({ lead_id: leadId }, { orderBy: 'created_at DESC' });
  if (rows.some(a => a.status === 'confirmed')) return '预约已确认';
  if (rows.some(a => a.status === 'proposed')) return '试驾意向 · 待确认时间';
  return '';
}

export function contactResultsPage(env: PageEnv, rc: RequestContext, dealer: Dealer, dealers: Dealer[]): Reply {
  const ctx = env.runtime.ctx;
  const q = rc.query.get('q')?.trim() ?? '';
  const accountId = rc.query.get('account_id') ?? '';
  const runId = rc.query.get('workflow_run_id') ?? '';
  const status = rc.query.get('delivery') ?? '';
  const requested = rc.query.get('filter') ?? 'contact';
  const filter = ['contact', 'following', 'needs_human', 'all'].includes(requested) ? requested : 'needs_human';
  const scope = { dealer: dealer.id, account_id: accountId || undefined, workflow_run_id: runId || undefined };
  const url = (extra: Record<string, string | undefined> = {}) => href('/conversations', { ...scope, filter, q: q || undefined, delivery: status || undefined, ...extra });
  const invalid = (accountId && ctx.db.table('xhs_accounts').get(accountId)?.dealer_id !== dealer.id) || (runId && ctx.db.table('workflow_runs').get(runId)?.dealer_id !== dealer.id);
  const taskIds = runId && !invalid ? new Set(getTaskLeadResults(ctx, dealer.id, runId).lead_ids) : null;
  const queue = messageQueue(ctx, dealer.id).filter(m => !accountId || m.account_id === accountId);
  const following = automaticFollowingLeadIds(queue);
  const human = new Set(queue.filter(m => m.bucket === 'needs_human').map(m => m.lead_id));
  const all = invalid ? [] : ctx.db.table('leads').findMany({ dealer_id: dealer.id }, { orderBy: 'updated_at DESC' }).filter(lead => !taskIds || taskIds.has(lead.id)).map(lead => {
    const convs = ctx.db.table('conversations').findMany({ lead_id: lead.id }, { orderBy: 'last_message_at DESC' }).filter(c => !accountId || c.account_id === accountId);
    const conversation = convs[0];
    const assignment = ctx.db.table('lead_assignments').findOne({ lead_id: lead.id, active: true });
    const captured = Boolean(lead.contact.phone?.trim() || lead.contact.wechat?.trim());
    const delivery = contactDelivery(ctx, lead.id);
    return { lead, conversation, captured, delivery, relevant: !accountId || convs.length > 0 || assignment?.account_id === accountId, human: human.has(lead.id) || convs.some(c => c.needs_human), following: following.has(lead.id) };
  }).filter(row => row.relevant);
  const matches = (row: typeof all[number], f: string) => f === 'contact' ? row.captured : f === 'following' ? row.following : f === 'needs_human' ? row.human : true;
  const filtered = all.filter(row => matches(row, filter) && (!q || [row.lead.username, row.lead.contact.phone, row.lead.contact.wechat, row.conversation?.slots.model, row.delivery?.salesperson].some(v => v?.toLowerCase().includes(q.toLowerCase()))) && (!status || (status === 'accepted' ? Boolean(row.delivery?.accepted_at) : !row.delivery?.accepted_at)));
  const rawPage = Number(rc.query.get('page') ?? '1');
  const pages = Math.max(1, Math.ceil(filtered.length / 50));
  const page = Math.min(pages, Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1);
  const rows = filtered.slice((page - 1) * 50, page * 50);
  const tz = dealerTz(dealer);
  const accounts = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealer.id });
  const accountsById = new Map(accounts.map(account => [account.id, account]));
  const inboxProblems = new Map(accounts.filter(account => account.status === 'active' && hasSalesAuthorization(ctx, account.id)).flatMap(account => {
    const health = inboxPollHealth(ctx, account.id);
    const message = inboxPollHoldReason(health);
    return message ? [[account.id, { reason: health?.reason, message }] as const] : [];
  }));
  const accountUrl = (id: string) => href('/accounts', { dealer: dealer.id }) + '#account-' + encodeURIComponent(id);
  const recovery: Banner[] = [...inboxProblems].filter(([id]) => !accountId || id === accountId).map(([id, health]) => {
    const action = health.reason === 'requires_auth' ? '前往扫码登录' : health.reason === 'challenge' ? '前往安全验证' : '查看账号';
    return { key: health.reason === 'requires_auth' ? 'account-login:' + id : undefined, placement: 'connection', tone: 'amber', html: `<strong>${esc(accountsById.get(id)?.nickname)}</strong><span>${esc(health.message)}。</span><a class="link" href="${esc(accountUrl(id))}">${action}</a>` };
  });
  const followingAccount = new Map(queue.filter(message => message.bucket === 'following' && message.account_id)
    .map(message => [message.lead_id, message.account_id]));

  const rowHtml = rows.map(({ lead, conversation, captured, delivery, human: needsHuman, following: inProgress }) => {
    const messages = conversation ? ctx.db.table('conversation_messages').findMany({ conversation_id: conversation.id }, { orderBy: 'created_at ASC' }) : [];
    const inbound = messages.filter(m => m.direction === 'inbound').at(-1);
    const outbound = messages.filter(m => m.direction === 'outbound' && ['sent', 'sent_manually'].includes(m.status)).at(-1);
    const origins = leadOrigins(ctx, dealer.id, lead.id, runId || undefined);
    const origin = origins[0];
    const model = conversation?.slots.model || '车型待确认';
    const appointment = appointmentOutcome(ctx, lead.id);
    const need = appointment || (conversation?.slots.usage ? scrubInternals(conversation.slots.usage) : inbound?.content ? inbound.content.slice(0, 100) : '需求待确认');
    const sender = accountsById.get(followingAccount.get(lead.id) ?? '');
    const interrupted = inProgress && sender && (sender.status !== 'active' || sender.removed_at || inboxProblems.has(sender.id));
    const next = lead.suppressed ? '客户已勿扰，请勿主动联系' : needsHuman ? scrubInternals(conversation?.handoff_reason || '查看待处理事项') : delivery?.accepted_at ? '销售已接手后续跟进' : captured ? '分配销售并确认接手' : interrupted ? '等待账号恢复后继续跟进' : inProgress ? '系统自动跟进中' : '暂无自动跟进任务';
    const rowNext = lead.suppressed ? '勿扰 · 请勿主动联系' : needsHuman ? '仍有待处理问题' : delivery?.accepted_at ? '由销售继续跟进' : captured ? '分配销售并确认接手' : interrupted ? '等待账号恢复' : inProgress ? '等待系统跟进结果' : '暂无自动跟进任务';
    const record = conversation ? href(`/conversations/${conversation.id}`, { ...scope, filter, record: '1' }) : href('/leads/' + lead.id, { dealer: dealer.id });
    return `<tbody data-contact-row><tr>
      <td class="cr-select">${captured ? `<input type="checkbox" aria-label="选择 ${esc(lead.username)}" data-contact-select value="${esc(lead.id)}" data-revision="${delivery?.revision ?? 0}">` : ''}</td>
      <td data-label="客户"><a class="cr-name" href="${esc(href('/leads/' + lead.id, { dealer: dealer.id }))}">${esc(lead.username)}</a><span class="cr-meta">${esc(conversation ? ctx.db.table('xhs_accounts').get(conversation.account_id)?.nickname ?? '账号已归档' : '客户资料')}</span></td>
      <td data-label="联系方式" class="cr-contact">${lead.contact.phone?.trim() ? `<span>手机 <strong>${esc(lead.contact.phone)}</strong></span>` : ''}${lead.contact.wechat?.trim() ? `<span>微信 <strong>${esc(lead.contact.wechat)}</strong></span>` : ''}${!captured ? '<span class="muted">尚未留资</span>' : ''}</td>
      <td data-label="需求"><strong>${esc(model)}</strong><span class="cr-meta cr-need">${esc(need)}</span></td>
      <td data-label="来源">${origin?.workflow_run_id ? `<a href="${esc(href('/leads', { dealer: dealer.id, workflow_run_id: origin.workflow_run_id }))}">${esc(origin.task_title || '搜索任务')}</a>` : '<span class="muted">未关联搜索任务</span>'}${origin?.query_text ? `<span class="cr-meta">搜索：${esc(origin.query_text)}</span>` : ''}</td>
      <td data-label="接手状态"><strong>${captured ? delivery?.accepted_at ? '已接手' : '待接手' : needsHuman ? '需要处理' : interrupted ? '跟进已暂停' : inProgress ? '自动跟进中' : '历史记录'}</strong><span class="cr-meta">${esc(delivery?.salesperson || (captured ? '销售待分配' : ''))}</span><span class="cr-meta${lead.suppressed || needsHuman ? ' cr-attention' : ''}">${esc(rowNext)}</span>${needsHuman && !lead.suppressed ? `<a class="cr-meta" href="${esc(record)}">查看处理事项</a>` : ''}</td>
      <td class="cr-summary-cell"><button class="btn btn-ghost btn-sm" type="button" data-contact-summary aria-expanded="false" aria-controls="summary-${esc(lead.id)}">对话摘要</button></td>
    </tr><tr id="summary-${esc(lead.id)}" class="cr-expanded" hidden><td colspan="7"><section aria-label="${esc(lead.username)}的对话摘要" class="cr-summary"><dl><dt>客户最近说</dt><dd>${esc(inbound?.content ?? '尚无客户回复记录')}</dd><dt>最近已发回复</dt><dd>${esc(outbound?.content ?? '尚无确认已发送的回复')}</dd><dt>下一步</dt><dd>${esc(next)}</dd>${delivery?.accepted_at ? `<dt>接手时间</dt><dd>${esc(fmtTime(delivery.accepted_at, tz))}</dd>` : ''}</dl><a href="${esc(record)}">${needsHuman ? '查看完整记录与处理事项' : '查看完整记录'}</a></section></td></tr></tbody>`;
  }).join('');
  const tabs = [['contact', '已留资'], ['following', '待自动跟进'], ['needs_human', '需要处理'], ['all', '全部客户']].map(([f,label]) => `<a href="${esc(url({ filter: f, page: undefined, delivery: undefined }))}" ${filter === f ? 'aria-current="page"' : ''}>${label}<span>${all.filter(r => matches(r, f)).length}</span></a>`).join('');
  const body = `<section class="contact-results" data-dealer="${esc(dealer.id)}"><header class="cr-heading"><div><h2>获客结果</h2><p>批量接手已留资客户，对话过程按需查看。</p></div><a class="link" href="${esc(href('/conversations', { dealer: dealer.id, view: 'mentions' }))}">查看互动通知</a></header><nav class="cr-tabs" aria-label="获客结果筛选">${tabs}</nav>
    ${invalid ? '<p role="alert">所选账号或搜索任务不属于当前门店。</p>' : ''}
    <form method="get" action="/conversations" class="cr-filters"><input type="hidden" name="dealer" value="${esc(dealer.id)}"><input type="hidden" name="filter" value="${filter}">${runId ? `<input type="hidden" name="workflow_run_id" value="${esc(runId)}">` : ''}<input name="q" aria-label="搜索获客结果" placeholder="客户、手机、微信、车型或销售" value="${esc(q)}"><select name="account_id" aria-label="联系账号"><option value="">全部账号</option>${accounts.map(a => `<option value="${esc(a.id)}"${a.id === accountId ? ' selected' : ''}>${esc(a.nickname)}</option>`).join('')}</select><select name="delivery" aria-label="接手状态"><option value="">全部接手状态</option><option value="pending"${status === 'pending' ? ' selected' : ''}>待接手</option><option value="accepted"${status === 'accepted' ? ' selected' : ''}>已接手</option></select><button class="btn btn-ghost" type="submit">筛选</button><a href="${esc(href('/conversations', { dealer: dealer.id, filter }))}">重置</a></form>
    <div class="cr-batch"><span data-contact-count role="status">已选 0 位</span><input aria-label="销售姓名" placeholder="销售姓名" maxlength="80" data-contact-salesperson><button class="btn btn-ghost" data-contact-action="assign" disabled>分配销售</button><button class="btn btn-primary" data-contact-action="accept" disabled>标记已接手</button><button class="btn btn-ghost" data-contact-action="export" disabled>导出所选</button><button class="btn btn-ghost" data-contact-action="reopen" disabled>退回待接手</button></div><p class="cr-feedback" role="status" aria-live="polite"></p>
    ${rows.length ? `<table class="cr-table"><thead><tr><th><input type="checkbox" aria-label="选择本页已留资客户" data-contact-all></th><th>客户</th><th>联系方式</th><th>当前需求</th><th>来源任务</th><th>销售接手</th><th><span class="sr-only">对话摘要</span></th></tr></thead>${rowHtml}</table>` : `<div class="cr-empty"><h3>${q || status || accountId || runId ? '没有符合筛选条件的客户' : filter === 'contact' ? '还没有客户留下联系方式' : '暂无客户'}</h3><p>${filter === 'contact' ? '客户留下微信或手机后会出现在这里，你可以批量分配给销售。' : '系统会按实际跟进结果更新此列表。'}</p><a href="${esc(href('/conversations', { dealer: dealer.id, filter: q || status || accountId || runId ? filter : 'following' }))}">${q || status || accountId || runId ? '清除筛选' : '查看自动跟进'}</a></div>`}
    <footer class="cr-pagination"><span>共 ${filtered.length} 位 · 第 ${page}/${pages} 页 · 每页 50 位</span>${page > 1 ? `<a href="${esc(url({ page: String(page - 1) }))}">上一页</a>` : ''}${page < pages ? `<a href="${esc(url({ page: String(page + 1) }))}">下一页</a>` : ''}</footer></section>`;
  return renderPage(env, rc, { title: '获客结果', h1: '获客结果', active: 'conversations', extraBanners: recovery, dealer, dealers, subtitle: dealer.name, body });
}
