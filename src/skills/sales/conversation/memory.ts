import type { AppContext } from '../../../app/context.ts';
import type { Conversation, ConversationMemory, ConversationMessage, ConversationSlots } from '../../../core/types.ts';
import { NotFoundError, PolicyError, ValidationError } from '../../../core/errors.ts';
import { newId } from '../../../core/ids.ts';
import { knowledgeContext, questionsIn } from './questions.ts';

export type { ConversationMemory, ConversationQuestion, ConversationReplyGrounding, ConversationRetrievalEvidence } from '../../../core/types.ts';

export function getConversationMemory(ctx: AppContext, conversationId: string): ConversationMemory {
  const conversation = ctx.db.table('conversations').get(conversationId);
  if (!conversation) throw new NotFoundError('conversation', conversationId);
  if (conversation.memory) {
    const memory = conversation.memory;
    // Preserve legacy non-question handoffs before the first summary refresh. Old generated worklists
    // are rebuilt from questions, so resolved questions cannot persist forever as an opaque reason.
    memory.handoff.reasons ??= memory.handoff.summary && !/^(?:请核实客户问题：|回复长度有限|待跟进问题：|客户当前情况：)/.test(memory.handoff.summary) ? [memory.handoff.summary] : [];
    return memory;
  }
  return {
    version: 0, current: conversation.slots, latest_message_id: null, latest_message_at: null,
    history: [], questions: [],
    handoff: { status: conversation.needs_human ? 'open' : 'none', summary: conversation.handoff_reason ?? '', updated_at: conversation.updated_at, actor: null, note: null },
    updated_at: conversation.updated_at,
  };
}

export function saveMemory(ctx: AppContext, conversationId: string, memory: ConversationMemory): void {
  ctx.db.table('conversations').update(conversationId, { memory, slots: memory.current });
}

/** Called only within the ingestion transaction. Older recovery evidence never rewinds customer context. */
export function rememberInbound(ctx: AppContext, conversation: Conversation, message: ConversationMessage, current: ConversationSlots): { memory: ConversationMemory; stale: boolean } {
  const memory = getConversationMemory(ctx, conversation.id);
  const latest = memory.latest_message_at ?? ctx.db.get<{ at: string | null }>(
    "SELECT MAX(created_at) AS at FROM conversation_messages WHERE conversation_id=? AND direction='inbound' AND id<>?", conversation.id, message.id,
  )?.at;
  const order = ctx.db.get<{ provider_sequence: string }>('SELECT provider_sequence FROM inbox_message_order WHERE message_id=?', message.id);
  const latestOrder = memory.latest_message_id ? ctx.db.get<{ provider_sequence: string }>('SELECT provider_sequence FROM inbox_message_order WHERE message_id=?', memory.latest_message_id) : undefined;
  const stale = order && latestOrder ? BigInt(order.provider_sequence) < BigInt(latestOrder.provider_sequence) : latest && Date.parse(message.created_at) < Date.parse(latest);
  if (stale) {
    const historical = questionsIn(message.content);
    for (const question of historical) memory.questions.push({
      id: newId('q'), message_id: message.id, ...question, context: current,
      status: 'deferred', response: null, facts: [], draft_id: null, created_at: message.created_at, updated_at: ctx.clock.iso(),
    });
    if (historical.length) { memory.updated_at = ctx.clock.iso(); saveMemory(ctx, conversation.id, memory); }
    return { memory, stale: true };
  }
  const previous = memory.current;
  const priorMessageId = memory.latest_message_id;
  if (JSON.stringify(previous) !== JSON.stringify(current)) memory.history.push({ message_id: message.id, at: message.created_at, before: previous, after: current });
  const clarification = new Set(memory.clarification_fields ?? []);
  for (const field of ['model', 'model_year', 'trim', 'usage'] as const) {
    if (current[field] != null) clarification.delete(field);
    else if (previous[field] != null && (field === 'model' || field === 'usage' || previous.model === current.model)) clarification.add(field);
  }
  if (!current.model) { clarification.delete('trim'); clarification.delete('model_year'); }
  memory.clarification_fields = [...clarification];
  memory.current = current;
  memory.version++;
  memory.latest_message_id = message.id;
  memory.latest_message_at = message.created_at;
  memory.updated_at = ctx.clock.iso();
  // Historical ready answers from another model remain visible but cannot be mistaken for current answers.
  for (const question of memory.questions) if (question.status === 'ready') { question.status = 'deferred'; question.updated_at = ctx.clock.iso(); }
  for (const question of questionsIn(message.content)) {
    // Only a pure ellipsis can reuse the immediately preceding turn's single topic.
    // Content words such as 停车 introduce new work even when prefixed with 那/它.
    if (question.kind === 'unknown' && /^(?:那|那么)?(?:它|这个|这项)?(?:要|需要|大概|一般)?(?:多久|多长时间|怎么样|如何|呢)[呢呀啊吗么?？。！!\s]*$/.test(question.text)) {
      const previousQuestions = memory.questions.filter(q => q.message_id === priorMessageId);
      const prior = previousQuestions[0];
      if (prior && prior.kind !== 'unknown' && previousQuestions.every(q => q.kind === prior.kind) &&
          JSON.stringify(knowledgeContext(prior.context)) === JSON.stringify(knowledgeContext(current))) question.kind = prior.kind;
    }
    memory.questions.push({
      id: newId('q'), message_id: message.id, ...question, context: current,
      status: 'open', response: null, facts: [], draft_id: null, created_at: message.created_at, updated_at: ctx.clock.iso(),
    });
  }
  if (memory.handoff.status === 'open') memory.handoff.summary = summarizeHandoff(memory);
  saveMemory(ctx, conversation.id, memory);
  return { memory, stale: false };
}

/** An operator's worklist includes every unresolved question in its original vehicle context. */
export function summarizeHandoff(memory: ConversationMemory): string {
  const context = (slots: ConversationSlots) => [slots.model, slots.trim, slots.model_year ? `${slots.model_year}款` : null,
    slots.location, slots.budget_max ? `预算上限${slots.budget_max}元` : null,
    slots.home_charging === false ? '无家充条件' : slots.home_charging === true ? '有家充条件' : null, slots.usage].filter(Boolean).join('、') || '车型及约束待确认';
  const actions = { open: '待核实并答复', ready: '已备答未发送，请审核后明确发送', deferred: '备答未发送或已过时，请重新核实并答复',
    missing: '缺少有效资料，请补充来源并核实', clarify: '需确认适用车型/年款/配置/地区', conflict: '资料冲突，请核对来源后答复' };
  const work = memory.questions.filter(q => q.status !== 'answered').map(q => `“${q.text}”（提问时：${context(q.context)}；${actions[q.status as keyof typeof actions]}）`);
  return [...(memory.handoff.reasons ?? []), work.length ? `待跟进问题：${work.join('；')}。` : '', `客户当前情况：${context(memory.current)}。`].filter(Boolean).join(' ');
}

export function handoffMemory(ctx: AppContext, conversationId: string, reason: string, questionsOnly = false): void {
  const memory = getConversationMemory(ctx, conversationId);
  const reasons = memory.handoff.status === 'open' ? memory.handoff.reasons ?? (memory.handoff.summary ? [memory.handoff.summary] : []) : [];
  if (!questionsOnly && !reasons.includes(reason)) reasons.push(reason);
  memory.handoff = { status: 'open', reasons, summary: '', updated_at: ctx.clock.iso(), actor: null, note: null };
  memory.handoff.summary = summarizeHandoff(memory);
  memory.updated_at = ctx.clock.iso();
  saveMemory(ctx, conversationId, memory);
}

function changeHandoff(ctx: AppContext, conversationId: string, actor: string, note: string, status: 'resolved' | 'open'): ConversationMemory {
  for (const [key, value] of [['actor', actor], ['note', note]] as const) if (typeof value !== 'string' || !value.trim()) throw new ValidationError(key, 'expected non-empty string');
  return ctx.db.tx(() => {
    const memory = getConversationMemory(ctx, conversationId);
    if (ctx.db.table('conversations').require(conversationId).status === 'closed') throw new PolicyError('conversation_closed', '对话已关闭，不能通过转人工操作重新开启');
    const at = ctx.clock.iso();
    memory.handoff = { ...memory.handoff, status, actor: actor.trim(), note: note.trim(), updated_at: at };
    memory.handoff.summary = summarizeHandoff(memory);
    memory.updated_at = at;
    // Human resolution records ownership of follow-up, never marks evidence/questions as answered.
    saveMemory(ctx, conversationId, memory);
    ctx.db.table('conversations').update(conversationId, { needs_human: status === 'open', status: status === 'open' ? 'handed_off' : 'open', handoff_reason: status === 'open' ? (memory.handoff.summary || note.trim()) : null });
    ctx.audit.event({ actor: actor.trim(), action: status === 'open' ? 'conversation.handoff_reopened' : 'conversation.handoff_resolved', entity_type: 'conversation', entity_id: conversationId, details: { note: note.trim(), summary: memory.handoff.summary } });
    return memory;
  });
}
export function resolveConversationHandoff(ctx: AppContext, conversationId: string, actor: string, note: string): ConversationMemory {
  return changeHandoff(ctx, conversationId, actor, note, 'resolved');
}
export function reopenConversationHandoff(ctx: AppContext, conversationId: string, actor: string, note: string): ConversationMemory {
  return changeHandoff(ctx, conversationId, actor, note, 'open');
}

export function markQuestionsAnswered(ctx: AppContext, message: ConversationMessage): void {
  if (!message.grounding) return;
  const memory = getConversationMemory(ctx, message.conversation_id);
  for (const question of memory.questions) if (message.grounding.question_ids.includes(question.id) && question.draft_id === message.id) {
    question.status = question.response && message.content.includes(question.response) ? 'answered' : 'deferred'; question.updated_at = ctx.clock.iso();
  }
  if (memory.handoff.status === 'open') memory.handoff.summary = summarizeHandoff(memory);
  saveMemory(ctx, message.conversation_id, memory);
}
