import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createTestContext } from '../../helpers/context.ts';
import { accountIdByPlatformId, dealerIdByKey, loadDealerFixture } from '../../helpers/fixtures.ts';
import { processInboundMessage, getConversationMemory, resolveConversationHandoff, reopenConversationHandoff, approveReply } from '../../../src/skills/sales/conversation/index.ts';

function setup() {
  const ctx = createTestContext();
  const summary = loadDealerFixture(ctx);
  const account = accountIdByPlatformId(summary, 'xhs-hz-sales-wang');
  const dealer = dealerIdByKey(summary, 'hz-bmw');
  let sequence = 0;
  const incoming = (content: string, extra = {}) => processInboundMessage(ctx, { account_id: account, platform_user_id: 'memory-customer', content, source: 'provider', provider_message_id: `memory-${++sequence}`, ...extra });
  return { ctx, account, dealer, incoming, summary };
}

it('persists corrected context, clears model-specific trim/year and rejects superseded drafts', async () => {
  const s = setup();
  const template = s.ctx.db.table('vehicles').findMany({})[0]!;
  s.ctx.db.table('dealers').update(s.dealer, { brands: ['BMW', 'XPeng'] });
  s.ctx.db.table('vehicles').insert({ ...template, id: 'fixture-g6', brand: 'XPeng', model: 'G6', model_zh: '小鹏G6', model_year: 2025, trim: '长续航Max', aliases: ['长续航Max'] });
  const first = await s.incoming('我看2025款小鹏G6长续航Max，预算25万，家里能装充电桩');
  assert.equal(getConversationMemory(s.ctx, first.conversation.id).current.trim, '长续航Max');
  assert.equal(getConversationMemory(s.ctx, first.conversation.id).current.model_year, 2025);
  const second = await s.incoming('改看小鹏G9，预算改成30万，家里不能装充电桩');
  const memory = getConversationMemory(s.ctx, second.conversation.id);
  assert.equal(memory.current.model, 'G9');
  assert.equal(memory.current.model_year, undefined);
  assert.equal(memory.current.trim, undefined);
  assert.equal(memory.current.home_charging, false);
  assert.equal(memory.current.budget_max, 300000);
  assert.ok(memory.history.some(change => change.message_id === first.message.id));
  if (first.reply_draft) await assert.rejects(approveReply(s.ctx, first.reply_draft.id, 'operator:test'), /已更新|过期|新消息/);
});

it('keeps unknown questions open and audits handoff resolution/reopen without answering them', async () => {
  const s = setup();
  const r = await s.incoming('它的电池质保怎么样？充电要多久？');
  const memory = getConversationMemory(s.ctx, r.conversation.id);
  assert.equal(memory.questions.length, 2);
  assert.equal(memory.handoff.status, 'open');
  assert.ok(memory.handoff.summary.includes('核实'));
  resolveConversationHandoff(s.ctx, r.conversation.id, 'operator:test', '已分配顾问核实');
  assert.equal(getConversationMemory(s.ctx, r.conversation.id).handoff.status, 'resolved');
  assert.ok(getConversationMemory(s.ctx, r.conversation.id).questions.every(q => q.status !== 'answered'));
  reopenConversationHandoff(s.ctx, r.conversation.id, 'operator:test', '客户仍需答复');
  assert.equal(getConversationMemory(s.ctx, r.conversation.id).handoff.status, 'open');
});

import { saveKnowledgeDocument, publishKnowledgeDocument, archiveKnowledgeDocument } from '../../../src/skills/operations/dealer-brain/index.ts';
import { markReplySentManually, sendReply } from '../../../src/skills/sales/conversation/index.ts';

function publish(s: ReturnType<typeof setup>, topic: string, content: string, extra = {}) {
  const d = saveKnowledgeDocument(s.ctx, s.dealer, { scope: 'brand', brand: 'BMW', topic, title: topic, content, source: '测试官方资料', source_locator: `test.md#${topic}`, ...extra }, 'operator:editor');
  publishKnowledgeDocument(s.ctx, s.dealer, d.id, 'operator:reviewer');
  return d;
}

it('answers pronoun followups against the current model, preserving unresolved earlier questions', async () => {
  const s = setup();
  s.ctx.db.table('dealers').update(s.dealer, { brands: ['BMW', 'XPeng'] });
  publish(s, 'warranty', '按G6官方质保手册执行。', { brand: 'XPeng', model: 'G6' });
  const g9 = publish(s, 'warranty', '按G9官方质保手册执行。', { brand: 'XPeng', model: 'G9' });
  await s.incoming('我看小鹏G6，它的质保怎么样？充电多久？');
  await s.incoming('现在改看小鹏G9');
  const followup = await s.incoming('那它的质保呢？');
  assert.ok(followup.reply_draft);
  assert.match(followup.reply_draft.content, /G9官方质保/);
  assert.doesNotMatch(followup.reply_draft.content, /G6官方/);
  assert.equal(followup.reply_draft.grounding?.context.model, 'G9');
  assert.equal(followup.reply_draft.grounding?.retrievals[0]?.documents[0]?.id, g9.id);
  const questions = getConversationMemory(s.ctx, followup.conversation.id).questions;
  assert.ok(questions.some(q => q.kind === 'charging' && q.status === 'missing'));
  assert.equal(questions.at(-1)?.status, 'ready');
  assert.equal(questions.at(-1)?.message_id, followup.message.id);
});

it('keeps two question outcomes separate and marks only the delivered answer as answered', async () => {
  const s = setup();
  publish(s, 'warranty', '电池保修范围以官方手册为准。', { model: 'i3' });
  const r = await s.incoming('宝马i3质保怎么样？充电需要多久？');
  assert.ok(r.reply_draft);
  const before = getConversationMemory(s.ctx, r.conversation.id);
  assert.equal(before.questions.length, 2);
  assert.equal(before.questions[0]?.status, 'ready');
  assert.equal(before.questions[1]?.status, 'missing');
  assert.equal(r.conversation.needs_human, true);
  await approveReply(s.ctx, r.reply_draft.id, 'operator:test');
  markReplySentManually(s.ctx, r.reply_draft.id, 'operator:test');
  const after = getConversationMemory(s.ctx, r.conversation.id);
  assert.equal(after.questions[0]?.status, 'answered');
  assert.equal(after.questions[1]?.status, 'missing');
  assert.ok(after.questions[0]?.facts.some(f => f.kind === 'knowledge'));
});

it('continues answering customer questions after contact capture', async () => {
  const s = setup();
  publish(s, 'warranty', '保修范围请查阅官方手册。', { model: 'i3' });
  const contact = await s.incoming('我想看宝马i3，手机号13800138000');
  assert.equal(contact.lead.contact.phone, '13800138000');
  const r = await s.incoming('它的质保怎么样？');
  assert.ok(r.reply_draft);
  assert.match(r.reply_draft.content, /官方手册/);
  assert.equal(r.lead.contact.phone, '13800138000');
  assert.equal(getConversationMemory(s.ctx, r.conversation.id).current.model, 'i3');
  assert.equal(getConversationMemory(s.ctx, r.conversation.id).questions.at(-1)?.message_id, r.message.id);
});

it('exposes missing discriminators and contradictions as actionable handoffs', async () => {
  const s = setup();
  publish(s, 'warranty', '电池保修按当前配置手册执行。', { model: 'i3', model_year: 2026, trim: 'eDrive35L', region: '杭州' });
  const clarify = await s.incoming('宝马i3质保怎么样？');
  assert.ok(clarify.reply_draft);
  assert.match(clarify.reply_draft.content, /年款、配置版本、使用地区/);
  assert.equal(getConversationMemory(s.ctx, clarify.conversation.id).questions.at(-1)?.status, 'clarify');
  assert.equal(clarify.reply_draft.grounding?.retrievals[0]?.status, 'clarify');
  publish(s, 'warranty', '本配置电池保修不适用。', { model: 'i3', model_year: 2026, trim: 'eDrive35L', region: '杭州' });
  const conflict = await s.incoming('杭州2026款宝马i3 35L质保怎么样？');
  assert.ok(conflict.reply_draft);
  assert.match(conflict.reply_draft.content, /资料有冲突/);
  assert.equal(getConversationMemory(s.ctx, conflict.conversation.id).questions.at(-1)?.status, 'conflict');
  assert.equal(conflict.reply_draft.fact_refs.length, 0);
  assert.match(getConversationMemory(s.ctx, conflict.conversation.id).handoff.summary, /资料冲突/);
});

it('rejects approval and explicit send after same-clock later inbound, resolution does not unblock old drafts', async () => {
  const s = setup();
  publish(s, 'warranty', '保修按官方手册执行。');
  const r = await s.incoming('宝马i3质保怎么样？');
  assert.ok(r.reply_draft);
  await approveReply(s.ctx, r.reply_draft.id, 'operator:test');
  await s.incoming('我改看宝马iX3');
  resolveConversationHandoff(s.ctx, r.conversation.id, 'operator:test', '由销售继续跟进');
  await assert.rejects(approveReply(s.ctx, r.reply_draft.id, 'operator:test'), (e: unknown) => (e as { code: string }).code === 'reply_stale');
  await assert.rejects(sendReply(s.ctx, r.reply_draft.id, 'operator:test'), (e: unknown) => (e as { code: string }).code === 'reply_stale');
});

it('reruns CURRENT applicability and compares document identities plus exact quotes before approval/send', async () => {
  const s = setup();
  const original = publish(s, 'warranty', '质保以官方保修手册为准。', { model: 'i3' });
  const r = await s.incoming('宝马i3的质保怎么样？');
  assert.ok(r.reply_draft);
  // A new applicable source with identical prose changes the evidence set although old FactRefs still verify.
  const additional = publish(s, 'warranty', original.content, { model: 'i3' });
  await assert.rejects(approveReply(s.ctx, r.reply_draft.id, 'operator:test'), (e: unknown) => (e as { code: string }).code === 'reply_knowledge_stale');
  archiveKnowledgeDocument(s.ctx, s.dealer, additional.id, 'operator:test');
  await approveReply(s.ctx, r.reply_draft.id, 'operator:test');
  // Context mutation without a newer message must also fail, including prose-only evidence.
  const conv = s.ctx.db.table('conversations').require(r.conversation.id);
  s.ctx.db.table('conversations').update(conv.id, { memory: { ...conv.memory!, current: { model: 'iX3' } } });
  await assert.rejects(sendReply(s.ctx, r.reply_draft.id, 'operator:test'), /上下文已更新/);
});

it('rejects expired and revised knowledge, while structured price/stock never use managed prose', async () => {
  const s = setup();
  publish(s, 'warranty', '质保以官方手册为准。', { valid_until: '2026-09-12' });
  const r = await s.incoming('宝马i3的质保怎么样？');
  assert.ok(r.reply_draft);
  s.ctx.clock.advance({ days: 2 });
  await assert.rejects(approveReply(s.ctx, r.reply_draft.id, 'operator:test'), /知识已更新或过期/);
  publish(s, 'price', '售价一元，现车很多。');
  const pricing = await s.incoming('宝马i3现在什么价格？还有现车吗？');
  assert.ok(pricing.reply_draft);
  assert.ok(pricing.reply_draft.fact_refs.some(f => f.kind === 'vehicle'));
  assert.ok(pricing.reply_draft.fact_refs.some(f => f.kind === 'inventory'));
  assert.ok(!pricing.reply_draft.fact_refs.some(f => f.kind === 'knowledge'));
  assert.doesNotMatch(pricing.reply_draft.content, /售价一元|现车很多/);
});

it('isolates account/customer memory and records older recovery without rewinding or generating a stale draft', async () => {
  const s = setup();
  const latest = await s.incoming('我看小鹏G9，预算30万，家里不能装充电桩', { received_at: '2026-09-12T01:00:00Z' });
  const snapshot = getConversationMemory(s.ctx, latest.conversation.id);
  const old = await s.incoming('我看小鹏G6，预算20万，家里能装充电桩', { received_at: '2026-09-12T00:00:00Z' });
  assert.equal(old.reply_draft, null);
  assert.deepEqual(getConversationMemory(s.ctx, latest.conversation.id), snapshot);
  assert.equal(old.conversation.slots.model, 'G9');
  const duplicate = await s.incoming(latest.message.content, { provider_message_id: latest.message.provider_message_id });
  assert.equal(duplicate.duplicate, true);
  assert.deepEqual(getConversationMemory(s.ctx, latest.conversation.id), snapshot);
  const otherAccount = accountIdByPlatformId(s.summary, 'xhs-hz-sales-li');
  const second = await s.incoming('我看宝马i3', { account_id: otherAccount });
  assert.notEqual(second.conversation.id, latest.conversation.id);
  assert.equal(getConversationMemory(s.ctx, second.conversation.id).current.model, 'i3');
  assert.equal(getConversationMemory(s.ctx, latest.conversation.id).current.model, 'G9');
  const otherCustomer = await s.incoming('我看宝马iX3', { platform_user_id: 'another-customer' });
  assert.equal(getConversationMemory(s.ctx, otherCustomer.conversation.id).current.model, 'iX3');
  assert.equal(getConversationMemory(s.ctx, latest.conversation.id).current.model, 'G9');
});

it('recognizes punctuation shorthand, two topic questions and an explicitly corrected budget', async () => {
  const s = setup();
  publish(s, 'warranty', '保修按官方手册执行。', { model: 'i3' });
  await s.incoming('我看宝马i3，预算25万');
  const r = await s.incoming('预算不是25万，是30万。质保？续航呢？');
  const memory = getConversationMemory(s.ctx, r.conversation.id);
  assert.equal(memory.current.budget_max, 300000);
  assert.deepEqual(memory.questions.filter(q => q.message_id === r.message.id).map(q => q.kind), ['warranty', 'configuration']);
  assert.equal(r.reply_draft?.grounding?.retrievals[0]?.topic, 'warranty');
});

it('does not claim a question answered when a human edits its answer out', async () => {
  const s = setup();
  publish(s, 'warranty', '保修按官方手册执行。');
  const r = await s.incoming('宝马i3质保？');
  assert.ok(r.reply_draft);
  await approveReply(s.ctx, r.reply_draft.id, 'operator:test', '顾问会核实后答复您。');
  markReplySentManually(s.ctx, r.reply_draft.id, 'operator:test');
  assert.equal(getConversationMemory(s.ctx, r.conversation.id).questions[0]?.status, 'deferred');
});

it('does not use a carried-brand generic document to answer a different current vehicle brand', async () => {
  const s = setup();
  const d = publish(s, 'warranty', '宝马保修按官方手册执行。');
  const r = await s.incoming('小鹏G9的质保？');
  assert.equal(getConversationMemory(s.ctx, r.conversation.id).current.brand, 'XPeng');
  assert.ok(r.reply_draft);
  assert.ok(!r.reply_draft.fact_refs.some(f => f.id === d.id));
  assert.doesNotMatch(r.reply_draft.content, /宝马保修/);
  assert.equal(r.reply_draft.grounding?.retrievals[0]?.status, 'missing');
});

it('retains questions from late recovery as deferred historical work without rewinding current context', async () => {
  const s = setup();
  const latest = await s.incoming('我看小鹏G9', { received_at: '2026-09-12T01:00:00Z' });
  const version = getConversationMemory(s.ctx, latest.conversation.id).version;
  const old = await s.incoming('小鹏G6质保？', { received_at: '2026-09-12T00:00:00Z' });
  const memory = getConversationMemory(s.ctx, latest.conversation.id);
  assert.equal(memory.current.model, 'G9');
  assert.equal(memory.latest_message_id, latest.message.id);
  assert.equal(memory.version, version);
  assert.equal(memory.questions.at(-1)?.message_id, old.message.id);
  assert.equal(memory.questions.at(-1)?.status, 'deferred');
  assert.equal(old.reply_draft, null);
});

it('isolates memory and document evidence for the same platform customer across tenants', async () => {
  const s = setup();
  const local = publish(s, 'warranty', '本集团保修按本集团官方手册执行。');
  const sh = dealerIdByKey(s.summary, 'sh-bmw');
  const other = accountIdByPlatformId(s.summary, 'xhs-sh-sales-zhao');
  s.ctx.db.table('dealer_groups').insert({ id: 'tenant-memory-other', name: '隔离集团', created_at: s.ctx.clock.iso() });
  s.ctx.db.table('dealers').update(sh, { group_id: 'tenant-memory-other' });
  s.ctx.db.table('xhs_accounts').update(other, { group_id: 'tenant-memory-other' });
  const foreign = saveKnowledgeDocument(s.ctx, sh, { scope: 'brand', brand: 'BMW', topic: 'warranty', title: '外集团资料', content: '外集团专用质保政策。', source: '外集团官方手册', source_locator: 'foreign.md' }, 'operator:test');
  publishKnowledgeDocument(s.ctx, sh, foreign.id, 'operator:test');
  const a = await s.incoming('宝马i3质保？');
  const b = await s.incoming('宝马X3质保？', { account_id: other });
  assert.notEqual(a.lead.id, b.lead.id);
  assert.equal(getConversationMemory(s.ctx, a.conversation.id).current.model, 'i3');
  assert.equal(getConversationMemory(s.ctx, b.conversation.id).current.model, 'X3');
  assert.ok(a.reply_draft?.fact_refs.some(f => f.id === local.id));
  assert.ok(b.reply_draft?.fact_refs.some(f => f.id === foreign.id));
  assert.ok(!a.reply_draft?.fact_refs.some(f => f.id === foreign.id));
  assert.ok(!b.reply_draft?.fact_refs.some(f => f.id === local.id));
});

it('compares exact retained quotes and rejects a newly published revision after approval', async () => {
  const s = setup();
  const original = publish(s, 'warranty', '质保按现行官方手册执行。');
  const r = await s.incoming('宝马i3质保？');
  assert.ok(r.reply_draft?.grounding);
  const saved = structuredClone(r.reply_draft.grounding);
  const forged = structuredClone(saved);
  forged.retrievals[0]!.facts[0]!.claim = '同一文档的伪造摘录';
  s.ctx.db.table('conversation_messages').update(r.reply_draft.id, { grounding: forged });
  await assert.rejects(approveReply(s.ctx, r.reply_draft.id, 'operator:test'), (e: unknown) => (e as { code: string }).code === 'reply_knowledge_stale');
  s.ctx.db.table('conversation_messages').update(r.reply_draft.id, { grounding: saved });
  await approveReply(s.ctx, r.reply_draft.id, 'operator:test');
  const revision = saveKnowledgeDocument(s.ctx, s.dealer, { scope: 'brand', brand: 'BMW', topic: 'warranty', title: '新质保资料', content: '质保改按新版官方手册执行。', source: '新手册', source_locator: 'revision.md', document_id: original.document_id, expected_version: original.version }, 'operator:test');
  publishKnowledgeDocument(s.ctx, s.dealer, revision.id, 'operator:test');
  await assert.rejects(sendReply(s.ctx, r.reply_draft.id, 'operator:test'), (e: unknown) => (e as { code: string }).code === 'reply_knowledge_stale');
});

it('handoff resolution/reopen cannot bypass an existing closed conversation', async () => {
  const s = setup();
  const r = await s.incoming('宝马i3质保？');
  s.ctx.db.table('conversations').update(r.conversation.id, { status: 'closed' });
  assert.throws(() => resolveConversationHandoff(s.ctx, r.conversation.id, 'operator:test', '核实'), /已关闭/);
  assert.throws(() => reopenConversationHandoff(s.ctx, r.conversation.id, 'operator:test', '继续核实'), /已关闭/);
  assert.equal(s.ctx.db.table('conversations').require(r.conversation.id).status, 'closed');
});

it('does not turn a new parking question into the previous warranty topic', async () => {
  const s = setup();
  const warranty = publish(s, 'warranty', '保修按官方手册执行。');
  await s.incoming('宝马i3质保？');
  const r = await s.incoming('那停车方便吗？');
  const question = getConversationMemory(s.ctx, r.conversation.id).questions.at(-1)!;
  assert.equal(question.kind, 'unknown');
  assert.equal(question.status, 'missing');
  assert.ok(r.reply_draft);
  assert.ok(!r.reply_draft.fact_refs.some(f => f.id === warranty.id));
  assert.doesNotMatch(r.reply_draft.content, /保修按官方手册/);
});

it('never appends a different model year as a stock alternative to an unavailable colour', async () => {
  const s = setup();
  const r = await s.incoming('2025款宝马i3有红色现车吗？');
  assert.ok(r.reply_draft);
  const stock = r.reply_draft.fact_refs.filter(f => f.kind === 'inventory');
  assert.equal(stock.length, 0, '2026 stock must not answer the explicit 2025 request');
  assert.doesNotMatch(r.reply_draft.content, /现车[1-9]|在途[1-9]/);
  await approveReply(s.ctx, r.reply_draft.id, 'operator:test');
});

it('uses a genuine elliptical referent only when the previous turn has one unambiguous topic', async () => {
  const s = setup();
  publish(s, 'warranty', '保修按官方手册执行。');
  await s.incoming('宝马i3质保？');
  const elliptical = await s.incoming('那它呢？');
  assert.equal(getConversationMemory(s.ctx, elliptical.conversation.id).questions.at(-1)?.kind, 'warranty');
  await s.incoming('质保怎么样？充电多久？');
  const ambiguous = await s.incoming('那它呢？');
  assert.equal(getConversationMemory(s.ctx, ambiguous.conversation.id).questions.at(-1)?.kind, 'unknown');
  assert.equal(getConversationMemory(s.ctx, ambiguous.conversation.id).questions.at(-1)?.status, 'missing');
});


it('persists corrected year and negative charging through the actual inbound API', async () => {
  const s = setup();
  await s.incoming('我看2025款i3，家里能装充电桩');
  const corrected = await s.incoming('不看2025款了，改看2026款i3，家里现在不能装充电桩，充电方便吗？');
  const memory = getConversationMemory(s.ctx, corrected.conversation.id);
  assert.equal(memory.current.model_year, 2026);
  assert.equal(memory.current.home_charging, false);
  assert.match(memory.handoff.summary, /无家充条件/);
  const positive = await s.incoming('之前不能装充电桩，现在可以装充电桩');
  assert.equal(getConversationMemory(s.ctx, positive.conversation.id).current.home_charging, true);
});

it('clears rejected context and requests clarification until a replacement is actually supplied', async () => {
  const s = setup();
  await s.incoming('我看2025款i3 35L');
  const rejected = await s.incoming('不看i3了');
  assert.equal(rejected.slots.model, undefined);
  assert.match(rejected.reply_draft!.content, /确认当前想了解的车型/);
  const followup = await s.incoming('价格呢？');
  assert.equal(getConversationMemory(s.ctx, followup.conversation.id).questions.at(-1)?.status, 'clarify');
  assert.equal(followup.reply_draft!.fact_refs.length, 0);
  await s.incoming('改看iX3');
  assert.deepEqual(getConversationMemory(s.ctx, followup.conversation.id).clarification_fields, []);
});

it('keeps every unresolved question with original context across model changes and later successful answers', async () => {
  const s = setup();
  publish(s, 'warranty', '质保按对应官方手册执行。', { model: 'iX3' });
  const first = await s.incoming('i3充电方便吗？');
  await s.incoming('不看i3了，改看iX3，附近停车方便吗？');
  const third = await s.incoming('那它质保怎么样？');
  const memory = getConversationMemory(s.ctx, third.conversation.id);
  assert.match(memory.handoff.summary, /i3充电方便吗/);
  assert.match(memory.handoff.summary, /提问时：i3/);
  assert.match(memory.handoff.summary, /附近停车方便吗/);
  assert.match(memory.handoff.summary, /质保怎么样/);
  assert.match(memory.handoff.summary, /已备答未发送/);
  assert.equal(memory.questions.find(q => q.message_id === first.message.id)?.status, 'missing');
  assert.equal(memory.questions.at(-1)?.status, 'ready');
  assert.ok(memory.questions.every(q => q.status !== 'answered'));
  await s.incoming('另外维修怎么安排？');
  const later = getConversationMemory(s.ctx, first.conversation.id);
  assert.match(later.handoff.summary, /备答未发送或已过时/);
  assert.match(later.handoff.summary, /i3充电方便吗/);
});

for (const reason of ['我要投诉你们', '还能再便宜点吗', '电话不是13800001234，改成13900001234']) {
  it(`preserves human followup reason after a later knowledge gap: ${reason}`, async () => {
    const s = setup();
    const first = await s.incoming(reason);
    const initial = getConversationMemory(s.ctx, first.conversation.id).handoff.reasons;
    assert.ok(initial?.length);
    await s.incoming('i3充电方便吗？');
    const later = getConversationMemory(s.ctx, first.conversation.id);
    assert.deepEqual(later.handoff.reasons, initial);
    assert.ok(initial.every(reason => later.handoff.summary.includes(reason)));
    assert.match(later.handoff.summary, /i3充电方便吗/);
  });
}


it('preserves legacy complaint summaries when optional durable reasons have not yet been written', async () => {
  const s = setup();
  const first = await s.incoming('我要投诉你们');
  const legacy = s.ctx.db.table('conversations').require(first.conversation.id).memory!;
  const reason = legacy.handoff.reasons![0];
  delete legacy.handoff.reasons;
  legacy.handoff.summary = reason;
  s.ctx.db.table('conversations').update(first.conversation.id, { memory: legacy });
  await s.incoming('i3充电多久？');
  const memory = getConversationMemory(s.ctx, first.conversation.id);
  assert.deepEqual(memory.handoff.reasons, [reason]);
  assert.ok(memory.handoff.summary.includes(reason));
  assert.match(memory.handoff.summary, /i3充电多久/);
});
