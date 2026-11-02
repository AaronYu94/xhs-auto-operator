import { automaticMessageView } from '../automatic-message-state.ts';
import type { CapabilityStatus } from '../../core/types.ts';
import type { AppContext } from '../../app/context.ts';
import { humanCapability, humanProblem } from '../humanize.ts';

export interface ReplyState {
  kind: 'draft' | 'manual' | 'failed' | 'uncertain' | 'automatic' | 'historical';
  title: string;
  description: string;
  canSend: boolean;
  submitting?: boolean;
  sendLabel?: string;
}

const RETRY_FALLBACK = '这条回复未发出，可以重试发送。';
// humanProblem may fall back to cleaned provider text. Only its known, fixed sentences belong in this panel.
const SAFE_RETRY_PROBLEMS = new Map([
  ['REQUIRES_AUTH', null],
  ['ECONNREFUSED', null],
  ['no endpoint configured', null],
  ['timeout', '小红书那边响应太慢，这次没成功，可以稍后重试。'],
  ['rate limit', null],
].map(([example, replacement]) => {
  const problem = humanProblem(example);
  return [problem, replacement ?? problem] as const;
}));

function retryDescription(reason: unknown): string {
  const problem = humanProblem(typeof reason === 'string' ? reason : null);
  return SAFE_RETRY_PROBLEMS.get(problem) ?? RETRY_FALLBACK;
}

function parseDetails(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw);
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** Audit evidence supplements a pending draft; it never establishes that the reply was sent. */
export function replyState(ctx: AppContext, messageId: string): ReplyState {
  const automatic = automaticMessageView(ctx, {kind: 'reply', id: messageId});
  if (automatic) return {kind: automatic.reconcile ? 'uncertain' : automatic.bucket === 'historical' ? 'historical' : 'automatic', title: automatic.title, description: automatic.description, canSend: false, submitting: automatic.submitting};
  const [event] = ctx.db.all<{ action: string; details: string }>(
    `SELECT action, details FROM audit_events
      WHERE entity_type = 'conversation_message' AND entity_id = ?
        AND action IN ('reply.approved', 'reply.send_failed', 'reply.send_started', 'reply.send_unavailable')
      ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    messageId,
  );
  if (!event) return { kind: 'draft', title: '待审核', description: '回复草稿尚未发送。', canSend: true };

  const details = parseDetails(event.details);
  if (event.action === 'reply.send_unavailable') {
    const status: CapabilityStatus = details.status === 'REQUIRES_AUTH' ? 'REQUIRES_AUTH' : details.status === 'REQUIRES_REVIEW' ? 'REQUIRES_REVIEW' : 'UNAVAILABLE';
    return { kind: 'manual', title: status === 'REQUIRES_AUTH' ? '账号需登录 · 未提交' : status === 'REQUIRES_REVIEW' ? '发送能力需确认 · 未提交' : '暂不能发送 · 未提交',
      description: `${humanCapability('send_messages', status, typeof details.reason === 'string' ? details.reason : null)}。这次没有提交回复；请到账号页处理后重新检测，也可用负责账号人工发送后登记。`,
      canSend: true, sendLabel: '重新检测并尝试发送' };
  }
  if (event.action === 'reply.send_started') return { kind: 'uncertain', title: '正在发送，等待结果', description: '这条回复正在提交，请等待结果，不要另发或登记。', canSend: false, submitting: true };
  if (event.action === 'reply.approved' && details.manual_send_required === true) {
    return {
      kind: 'manual',
      title: '已审核 · 待发送',
      description: '发送能力尚未检测。可检测后尝试发送；也可复制到小红书，发出后再登记。',
      sendLabel: '检测并尝试发送',
      canSend: true,
    };
  }
  if (event.action === 'reply.send_failed' && details.retryable === true && details.status !== 'REQUIRES_REVIEW') {
    return { kind: 'failed', title: '发送失败', description: retryDescription(details.reason), canSend: true };
  }
  return {
    kind: 'uncertain',
    title: '发送结果待确认',
    description: '先在小红书核对这条回复；确认已发出后再登记，避免重复发送。',
    canSend: false,
  };
}
