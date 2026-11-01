import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { replyState } from '../../../src/server/pages/reply-state.ts';
import { createTestContext, type TestContext } from '../../helpers/context.ts';

const MESSAGE_ID = 'msg_reply_state';

function event(ctx: TestContext, action: string, details: Record<string, unknown>, entityId = MESSAGE_ID): string {
  return ctx.audit.event({ actor: 'operator:test', action, entity_type: 'conversation_message', entity_id: entityId, details }).id;
}

describe('pending reply state from audit evidence', () => {
  it('shows an unaudited draft as pending review and ignores other messages and unrelated events', () => {
    const ctx = createTestContext();
    event(ctx, 'reply.approved', { manual_send_required: true }, 'msg_other_reply');
    event(ctx, 'conversation.message_received', {});
    ctx.audit.event({ actor: 'test', action: 'reply.approved', entity_type: 'outreach', entity_id: MESSAGE_ID, details: { manual_send_required: true } });
    assert.deepEqual(replyState(ctx, MESSAGE_ID), {
      kind: 'draft', title: '待审核', description: '回复草稿尚未发送。', canSend: true,
    });
    ctx.db.close();
  });

  it('shows an approval requiring manual send without claiming delivery', () => {
    const ctx = createTestContext();
    event(ctx, 'reply.approved', { manual_send_required: true, capability_status: 'UNAVAILABLE' });
    const state = replyState(ctx, MESSAGE_ID);
    assert.equal(state.kind, 'manual');
    assert.equal(state.canSend, true);
    assert.match(state.title, /待人工发送/);
    assert.match(state.description, /发出后再登记/);
    ctx.db.close();
  });

  for (const [label, details, kind] of [
    ['a confirmed retryable failure', { retryable: true, status: 'UNAVAILABLE' }, 'failed'],
    ['review even when marked retryable', { retryable: true, status: 'REQUIRES_REVIEW' }, 'uncertain'],
    ['a nonretryable failure', { retryable: false, status: 'UNAVAILABLE' }, 'uncertain'],
    ['a failure without retry evidence', { status: 'UNAVAILABLE' }, 'uncertain'],
    ['a truthy string is not retry evidence', { retryable: 'true', status: 'UNAVAILABLE' }, 'uncertain'],
  ] as const) {
    it(`handles ${label}`, () => {
      const ctx = createTestContext();
      event(ctx, 'reply.send_failed', details);
      const state = replyState(ctx, MESSAGE_ID);
      assert.equal(state.kind, kind);
      assert.equal(state.canSend, kind === 'failed');
      if (kind === 'uncertain') assert.match(state.description, /小红书核对/);
      ctx.db.close();
    });
  }

  for (const manualSendRequired of [false, undefined, 'true']) {
    it(`does not infer a send outcome from approval with manual_send_required=${String(manualSendRequired)}`, () => {
      const ctx = createTestContext();
      event(ctx, 'reply.approved', { manual_send_required: manualSendRequired, capability_status: 'AVAILABLE' });
      assert.equal(replyState(ctx, MESSAGE_ID).kind, 'uncertain');
      assert.equal(replyState(ctx, MESSAGE_ID).canSend, false);
      ctx.db.close();
    });
  }

  it('uses insertion order for tied timestamps and lets a later approval supersede an earlier failure', () => {
    const ctx = createTestContext();
    const failed = event(ctx, 'reply.send_failed', { retryable: true, status: 'UNAVAILABLE' });
    const approved = event(ctx, 'reply.approved', { manual_send_required: true });
    assert.equal(ctx.db.table('audit_events').require(failed).created_at, ctx.db.table('audit_events').require(approved).created_at);
    assert.equal(replyState(ctx, MESSAGE_ID).kind, 'manual');
    event(ctx, 'reply.send_failed', { retryable: false, status: 'REQUIRES_REVIEW' });
    assert.equal(replyState(ctx, MESSAGE_ID).kind, 'uncertain');
    ctx.db.close();
  });

  it('orders by timestamp before insertion order', () => {
    const ctx = createTestContext();
    const approved = event(ctx, 'reply.approved', { manual_send_required: true });
    ctx.db.table('audit_events').update(approved, { created_at: '2026-09-12T03:00:00.000Z' });
    event(ctx, 'reply.send_failed', { retryable: true, status: 'UNAVAILABLE' });
    assert.equal(replyState(ctx, MESSAGE_ID).kind, 'manual');
    ctx.db.close();
  });

  it('renders safe mapped causes and never promises an automatic retry', () => {
    const ctx = createTestContext();
    event(ctx, 'reply.send_failed', { retryable: true, status: 'UNAVAILABLE', reason: 'REQUIRES_AUTH: acc_secret123 http://127.0.0.1:18060/mcp' });
    assert.match(replyState(ctx, MESSAGE_ID).description, /重新扫码登录/);
    event(ctx, 'reply.send_failed', { retryable: true, status: 'UNAVAILABLE', reason: 'timeout XHS_DM_SENDER msg_secret123' });
    const state = replyState(ctx, MESSAGE_ID);
    assert.match(state.description, /可以稍后重试/);
    assert.doesNotMatch(state.description, /自动|XHS_|msg_|timeout/);
    ctx.db.close();
  });

  it('keeps adversarial and unmapped audit details out of visible text', () => {
    const ctx = createTestContext();
    const reasons: unknown[] = [
      '无法执行 <script>alert(1)</script> custom_backend_token=secret msg_secret123 XHS_DM_SENDER http://127.0.0.1:18060/mcp',
      '任意诊断和内部说明：internal_worker.sendMessage 请求失败',
      { toString: 'REQUIRES_AUTH', secret: 'do not show me' },
      ['timeout'],
      null,
    ];
    for (const reason of reasons) {
      event(ctx, 'reply.send_failed', { retryable: true, status: 'UNAVAILABLE', reason });
      assert.equal(replyState(ctx, MESSAGE_ID).description, '这条回复未发出，可以重试发送。');
    }
    ctx.db.close();
  });

  it('treats malformed or non-object details as uncertain evidence', () => {
    const ctx = createTestContext();
    const id = event(ctx, 'reply.send_failed', {});
    for (const raw of ['not JSON', 'null', '[]', '"retryable"']) {
      ctx.db.run('UPDATE audit_events SET details = ? WHERE id = ?', raw, id);
      assert.equal(replyState(ctx, MESSAGE_ID).kind, 'uncertain');
      assert.equal(replyState(ctx, MESSAGE_ID).canSend, false);
    }
    ctx.db.close();
  });
});
