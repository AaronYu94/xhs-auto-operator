import assert from 'node:assert/strict';
import { it } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppContext } from '../../src/app/context.ts';
import { createTestContext } from '../helpers/context.ts';
import { accountIdByPlatformId, dealerIdByKey, loadDealerFixture } from '../helpers/fixtures.ts';
import { conversationContext } from '../../src/server/pages/conversation-context.ts';
import { SimulationXhsProvider } from '../../src/providers/xhs/simulation.ts';
import { archiveKnowledgeDocument, publishKnowledgeDocument, saveKnowledgeDocument } from '../../src/skills/operations/dealer-brain/index.ts';
import { approveReply, getConversationMemory, markReplySentManually, processInboundMessage, reopenConversationHandoff, resolveConversationHandoff, sendReply } from '../../src/skills/sales/conversation/index.ts';

function setup() {
  const ctx = createTestContext();
  const fixture = loadDealerFixture(ctx);
  const dealer = dealerIdByKey(fixture, 'hz-bmw');
  const account = accountIdByPlatformId(fixture, 'xhs-hz-sales-wang');
  ctx.xhs = SimulationXhsProvider.fromFile(ctx.clock, undefined, { send_messages: true, account_platform_ids: Object.fromEntries(Object.entries(fixture.account_ids).map(([external, id]) => [id, external])) });
  let sequence = 0;
  const inbound = (content: string) => processInboundMessage(ctx, { account_id: account, platform_user_id: 'restart-customer', content, source: 'provider', provider_message_id: `persist-${++sequence}` });
  const doc = saveKnowledgeDocument(ctx, dealer, { scope: 'brand', brand: 'BMW', topic: 'warranty', title: '质保资料', content: '质保按官方保修手册执行。', source: '测试手册', source_locator: 'fixture.md#warranty', model: 'i3' }, 'operator:editor');
  publishKnowledgeDocument(ctx, dealer, doc.id, 'operator:reviewer');
  return { ctx, fixture, dealer, account, inbound, doc };
}

it('persists context, question evidence, draft retrieval and audited resolve/reopen across SQLite restart', async () => {
  const s = setup();
  let sends = 0;
  s.ctx.xhs.sendMessage = async () => { sends++; throw new Error('inbound must not send'); };
  await s.inbound('我看宝马i3，预算25万，家里不能装充电桩');
  const r = await s.inbound('质保怎么样？充电多久？');
  assert.ok(r.reply_draft);
  const before = getConversationMemory(s.ctx, r.conversation.id);
  resolveConversationHandoff(s.ctx, r.conversation.id, 'operator:alice', '已安排顾问核实充电条件');
  reopenConversationHandoff(s.ctx, r.conversation.id, 'operator:bob', '客户仍需答复');
  const expected = getConversationMemory(s.ctx, r.conversation.id);
  const dir = mkdtempSync(join(tmpdir(), 'conversation-memory-'));
  const file = join(dir, 'restart.db');
  s.ctx.db.raw.exec(`VACUUM INTO '${file}'`);
  const fresh = createAppContext({ dbPath: file, clock: s.ctx.clock });
  try {
    assert.deepEqual(getConversationMemory(fresh, r.conversation.id), expected);
    assert.equal(expected.current.home_charging, false);
    assert.deepEqual(fresh.db.table('conversation_messages').require(r.reply_draft.id).grounding, r.reply_draft.grounding);
    assert.equal(fresh.db.table('audit_events').count({ entity_id: r.conversation.id, action: 'conversation.handoff_resolved' }), 1);
    assert.equal(fresh.db.table('audit_events').count({ entity_id: r.conversation.id, action: 'conversation.handoff_reopened' }), 1);
    assert.deepEqual(expected.questions, before.questions);
    assert.equal(sends, 0);
    const count = fresh.db.table('conversation_messages').count();
    const duplicate = await processInboundMessage(fresh, { account_id: s.account, platform_user_id: 'restart-customer', content: r.message.content, source: 'provider', provider_message_id: r.message.provider_message_id });
    assert.ok(duplicate.duplicate);
    assert.equal(fresh.db.table('conversation_messages').count(), count);
    assert.deepEqual(getConversationMemory(fresh, r.conversation.id), expected);
  } finally { fresh.db.close(); s.ctx.db.close(); rmSync(dir, { recursive: true, force: true }); }
});

it('does not submit when knowledge changes during capability await, and keeps historical unknown reconciliation possible', async () => {
  const s = setup();
  const r = await s.inbound('宝马i3质保？');
  const id = r.reply_draft!.id;
  await approveReply(s.ctx, id, 'operator:alice');
  const capabilities = s.ctx.xhs.capabilities.bind(s.ctx.xhs);
  let calls = 0;
  s.ctx.xhs.sendMessage = async () => { calls++; return { ok: false, status: 'REQUIRES_REVIEW', reason: 'unknown', retryable: false }; };
  s.ctx.xhs.capabilities = async account => {
    archiveKnowledgeDocument(s.ctx, s.dealer, s.doc.id, 'operator:editor');
    return capabilities(account);
  };
  await assert.rejects(sendReply(s.ctx, id, 'operator:alice'), /知识已更新或过期/);
  assert.equal(calls, 0);
  // A distinct currently grounded draft enters an unknown send attempt.
  s.ctx.xhs.capabilities = capabilities;
  const price = await s.inbound('宝马i3现在什么价格？');
  const pendingId = price.reply_draft!.id;
  await approveReply(s.ctx, pendingId, 'operator:alice');
  await sendReply(s.ctx, pendingId, 'operator:alice');
  assert.equal(calls, 1);
  await s.inbound('现在不看i3了，我改看宝马iX3');
  await assert.rejects(sendReply(s.ctx, pendingId, 'operator:alice'), (e: unknown) => (e as { code: string }).code === 'reply_send_unknown');
  await assert.rejects(approveReply(s.ctx, pendingId, 'operator:alice'), (e: unknown) => (e as { code: string }).code === 'reply_send_unknown');
  assert.equal(markReplySentManually(s.ctx, pendingId, 'operator:alice').status, 'sent_manually');
  assert.equal(getConversationMemory(s.ctx, price.conversation.id).current.model, 'iX3');
  assert.equal(calls, 1);
});


it('renders conflict and clarification evidence after draft supersession and SQLite reload without making it deliverable', async () => {
  const s = setup();
  const conflict = saveKnowledgeDocument(s.ctx, s.dealer, { scope: 'brand', brand: 'BMW', topic: 'warranty', title: '争议质保来源', content: '该条件不适用质保。', source: '争议手册', source_locator: 'https://example.com/disputed', model: 'i3' }, 'operator:editor');
  publishKnowledgeDocument(s.ctx, s.dealer, conflict.id, 'operator:reviewer');
  const configuration = saveKnowledgeDocument(s.ctx, s.dealer, { scope: 'brand', brand: 'BMW', topic: 'configuration', title: '年款配置来源', content: '配置按对应年款目录执行。', source: '配置目录', source_locator: 'https://example.com/configuration', model: 'i3', model_year: 2026 }, 'operator:editor');
  publishKnowledgeDocument(s.ctx, s.dealer, configuration.id, 'operator:reviewer');
  const first = await s.inbound('i3质保怎么样？配置怎么样？');
  assert.ok(first.reply_draft);
  const memory = getConversationMemory(s.ctx, first.conversation.id);
  assert.deepEqual(memory.questions.map(q => q.status), ['conflict', 'clarify']);
  assert.deepEqual(first.reply_draft.grounding!.question_ids, []);
  assert.ok(memory.questions.every(q => q.draft_id === null));
  await s.inbound('另外充电多久？');
  const check = (ctx: typeof s.ctx) => {
    const html = conversationContext(ctx, first.conversation.id, s.dealer, 'Asia/Shanghai');
    for (const doc of [s.doc, conflict, configuration]) {
      assert.ok(html.includes(`${doc.title} · v1`)); assert.ok(html.includes(doc.source));
      assert.ok(html.includes(`document=${doc.id}`)); assert.ok(html.includes(doc.source_locator));
    }
    assert.match(html, /需确认适用信息：年款/);
    assert.match(html, /来源冲突，需要人工核对/);
    assert.equal(getConversationMemory(ctx, first.conversation.id).questions.filter(q => q.status === 'answered').length, 0);
  };
  check(s.ctx);
  const dir = mkdtempSync(join(tmpdir(), 'conversation-evidence-'));
  const file = join(dir, 'restart.db');
  s.ctx.db.raw.exec(`VACUUM INTO '${file}'`);
  const fresh = createAppContext({ dbPath: file, clock: s.ctx.clock });
  try { check(fresh as typeof s.ctx); } finally { fresh.db.close(); s.ctx.db.close(); rmSync(dir, { recursive: true, force: true }); }
});
