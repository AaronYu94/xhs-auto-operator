/** Read-only projection of durable conversation memory and retained reply evidence. */
import type { AppContext } from '../../app/context.ts';
import type { ConversationQuestion, ConversationSlots, FactRef } from '../../core/types.ts';
import { listKnowledgeDocuments } from '../../skills/operations/dealer-brain/index.ts';
import { getConversationMemory } from '../../skills/sales/conversation/index.ts';
import { humanActor } from '../humanize.ts';
import { esc, fmtTime, href } from '../render.ts';
import { knowledgeLink, sourceLocator } from './knowledge.ts';

const SLOT_LABELS: Record<keyof ConversationSlots, string> = {
  brand:'品牌', model:'车型', model_year:'年款', trim:'配置', budget_min:'预算下限', budget_max:'预算上限',
  home_charging:'家充条件', usage:'用车场景', location:'地区', purchase_timeframe:'购车时间', financing:'贷款意向',
  leasing:'租赁意向', trade_in:'置换意向', trade_in_vehicle:'置换车辆', contact_phone:'客户自留手机', contact_wechat:'客户自留微信',
  appointment_intent:'预约意向', appointment_time_text:'预约意向原话', appointment_at:'预约意向时间', competing_models:'对比车型',
};
export function memorySlots(slots: ConversationSlots): string {
  const rows = (Object.keys(SLOT_LABELS) as (keyof ConversationSlots)[]).filter(k => slots[k] != null).map(k => {
    const v = slots[k];
    const value = k === 'home_charging' ? (v ? '可安装家充' : '不能安装家充') : typeof v === 'boolean' ? (v ? '有' : '无') : Array.isArray(v) ? v.join('、') : ['budget_min','budget_max'].includes(k) ? `${Number(v) / 10000} 万元` : String(v);
    return `<div><dt>${SLOT_LABELS[k]}</dt><dd>${esc(value)}</dd></div>`;
  }).join('');
  return rows ? `<dl class="kb-meta">${rows}</dl>` : '<p class="muted">尚未确认客户需求。登记客户原话后，当前需求会保留在这里。</p>';
}
const QUESTION_LABEL: Record<ConversationQuestion['status'], string> = {open:'待处理',ready:'已备答 · 尚未发送',answered:'已答复 · 已确认发送',missing:'缺少资料',clarify:'需要补充信息',conflict:'资料冲突',deferred:'待继续跟进'};
export function conversationContext(ctx: AppContext, conversationId: string, dealerId: string, tz: string): string {
  const memory = getConversationMemory(ctx, conversationId);
  const conversation = ctx.db.table('conversations').require(conversationId);
  const outstanding = memory.questions.filter(q => q.status !== 'answered');
  const answered = memory.questions.filter(q => q.status === 'answered');
  const documents = listKnowledgeDocuments(ctx, dealerId);
  const messages = ctx.db.table('conversation_messages').findMany({ conversation_id: conversationId });
  const fact = (f: FactRef) => {
    const d = documents.find(d => d.id === f.id);
    return `<blockquote>${esc(f.claim)}</blockquote>${d ? `<a href="${esc(knowledgeLink(dealerId, d.id))}">${esc(d.title)} · v${d.version}</a><p class="small">${esc(d.source)} · ${sourceLocator(d.source_locator)}</p>` : `<p class="small">${f.kind === 'knowledge' ? '历史引用资料，当前门店已无法查看' : `<a href="${esc(href('/vehicles', { dealer: dealerId }))}">核对门店车型与业务资料</a>`}</p>`}`;
  };
  const question = (q: ConversationQuestion) => {
    // Evidence exists for missing/conflicting/deferred work too; draft_id is delivery eligibility only.
    const retrievals = messages.flatMap(m => m.grounding?.retrievals.filter(r => r.question_id === q.id) ?? []);
    return `<article class="cv-question"><div class="cv-question-head"><strong>${esc(q.text)}</strong><span class="cv-question-status">${QUESTION_LABEL[q.status]}</span></div><p class="small"><a href="#message-${esc(q.message_id)}">查看客户原话</a> · ${esc(fmtTime(q.created_at, tz))}</p>
      <details><summary>提问时需求与回复依据</summary>${memorySlots(q.context)}${q.response ? `<p>${q.status === 'answered' ? '已发送答复' : '保留的备答原文（不代表已发送）'}</p><blockquote>${esc(q.response)}</blockquote>` : ''}${q.facts.map(fact).join('')}${retrievals.map(r => `<p>${r.status === 'missing' ? '尚无可用资料，请补充来源。' : r.status === 'clarify' ? '需确认适用信息：' + r.missing.map(x => ({brand:'品牌',model:'车型',model_year:'年款',trim:'配置',region:'地区'}[x] ?? x)).join('、') : r.status === 'conflict' ? '来源冲突，需要人工核对。' : '以下是当时起草使用的引用记录，发送前会重新核对。'}</p>${r.documents.map(d => `<p><a href="${esc(knowledgeLink(dealerId, d.id))}">${esc(d.title)} · v${d.version}</a> · ${esc(d.source)} · ${sourceLocator(d.source_locator)}</p>`).join('')}`).join('')}${!q.facts.length && !retrievals.length ? '<p class="muted">尚无可引用的回复依据，请核对客户问题与门店资料。</p>' : ''}</details></article>`;
  };
  const h = memory.handoff;
  const canHandoff = conversation.status !== 'closed';
  return `<details class="cv-memory"><summary>当前需求与跟进<span>${esc(memory.current.model ?? '车型待确认')} · ${outstanding.length} 个待答问题${h.status === 'open' ? ' · 需要人工' : h.status === 'resolved' ? ' · 人工已处理' : ''}</span></summary><div class="cv-memory-body">
    <h3>当前客户需求</h3>${memorySlots(memory.current)}${memory.latest_message_id ? `<p class="small">最近原话：<a href="#message-${esc(memory.latest_message_id)}">${esc(fmtTime(memory.latest_message_at ?? memory.updated_at, tz))}</a></p>` : ''}
    ${memory.initial_signals?.length ? `<details><summary>首次需求来源 · 客户历史原话</summary>${memory.initial_signals.map(s => `<article><p class="small">${esc(fmtTime(s.at, tz))} · 已保留的客户线索</p><blockquote>${esc(s.content)}</blockquote>${memorySlots(s.slots)}</article>`).join('')}</details>` : ''}
    <details><summary>需求变更记录 · ${memory.history.length} 次</summary>${memory.history.length ? memory.history.map(x => `<div class="cv-history-entry"><a href="#message-${esc(x.message_id)}">${esc(fmtTime(x.at, tz))} · 查看原话</a><details><summary>变更前</summary>${memorySlots(x.before)}</details><strong>变更后</strong>${memorySlots(x.after)}</div>`).join('') : '<p class="muted">暂无需求变更记录。</p>'}</details>
    <h3>待答问题 · ${outstanding.length}</h3><p class="small muted">备答和待继续跟进的问题仍需处理；仅确认发送后的答复计为已答复。</p>${outstanding.map(question).join('') || '<p>暂无待答问题。</p>'}
    ${answered.length ? `<details><summary>已答复问题 · ${answered.length}</summary>${answered.map(question).join('')}</details>` : ''}
    <h3>人工跟进</h3><p>${h.status === 'open' ? '需要人工处理' : h.status === 'resolved' ? '已记录人工处理' : '暂无人工接手事项'}</p>${h.summary ? `<p>${esc(h.summary)}</p>` : ''}${h.note ? `<p>处理记录：${esc(h.note)} · ${esc(h.actor ? humanActor(h.actor) : '')} · ${esc(fmtTime(h.updated_at, tz))}</p>` : ''}
    ${canHandoff ? `<form class="cv-handoff-form" data-handoff-form data-url="${esc(href(`/api/conversations/${conversationId}/handoff/${h.status === 'open' ? 'resolve' : 'reopen'}`, { dealer: dealerId }))}"><label>跟进说明<textarea name="note" required maxlength="1000" placeholder="记录已核实的事项与下一步负责人"></textarea></label><p class="small muted">记录处理只更新人工跟进状态，待答问题会保留。</p><div class="row"><button class="btn btn-ghost btn-sm" type="submit">${h.status === 'open' ? '记录已处理' : '重新跟进'}</button><span role="alert" data-knowledge-feedback></span></div></form>` : '<p class="muted">对话已关闭，保留跟进历史供核对。</p>'}
    <p class="small"><a href="${esc(href('/knowledge', { dealer: dealerId }))}">查看并补充知识资料</a></p></div></details>`;
}
