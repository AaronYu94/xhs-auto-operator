/**
 * What 待我处理 needs to settle an item without opening it: the draft itself, what the customer said, who sends it and
 * whether this account can send from here. Read-only; every action still goes through the item's own API, with the
 * same guards as on the item's page (approve / mark-sent / send re-check everything server-side).
 */
import type { AppContext } from '../app/context.ts';
import { getBrandInfo, modelDisplayName } from '../domain/automotive-lexicon.ts';
import { DM_SEND_UNKNOWN_MARK } from '../providers/xhs/dm-send.ts';
import { scrubInternals } from './humanize.ts';
import { isRecentCheck } from './pages/connection-state.ts';
import { latestCapability } from './pages/shell.ts';
import type { WorkCategory } from './work-queue.ts';

export type InlineItem =
  | {
      kind: 'outreach';
      id: string;
      status: 'READY_FOR_REVIEW' | 'APPROVED';
      message: string;
      account_name: string | null;
      /** the account's send capability was confirmed by a recent live check and the last send is not of unknown outcome */
      can_send: boolean;
      customer: { said: string | null; vehicle: string | null; score: number | null };
    }
  | { kind: 'reply'; id: string; draft: string; customer_said: string | null; account_name: string | null }
  | { kind: 'post'; id: string; title: string; excerpt: string; image_count: number; account_name: string | null }
  | { kind: 'appointment'; id: string; detail: string | null };

const clip = (s: string | null | undefined, n: number) => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t ? ([...t].length > n ? [...t].slice(0, n).join('') + '…' : t) : null;
};

export function inlineFor(ctx: AppContext, categoryId: string, itemId: string): InlineItem | null {
  const nickname = (accountId: string | null | undefined) =>
    accountId ? scrubInternals(ctx.db.table('xhs_accounts').get(accountId)?.nickname ?? '') || null : null;
  if (categoryId === 'outreach' || categoryId === 'send') {
    const o = ctx.db.table('outreach').get(itemId);
    if (!o || (o.status !== 'READY_FOR_REVIEW' && o.status !== 'APPROVED')) return null;
    const lead = ctx.db.table('leads').get(o.lead_id);
    const signal = lead?.primary_signal_id ? ctx.db.table('lead_signals').get(lead.primary_signal_id) : null;
    const cap = latestCapability(ctx, 'send_messages', o.account_id);
    const canSend = o.status === 'APPROVED' && cap?.status === 'AVAILABLE' && isRecentCheck(cap.checked_at, ctx.clock.now().getTime()) && !(o.blocked_reason ?? '').includes(DM_SEND_UNKNOWN_MARK);
    const intent = lead?.intent;
    return {
      kind: 'outreach',
      id: o.id,
      status: o.status,
      message: o.message,
      account_name: nickname(o.account_id),
      can_send: canSend,
      customer: {
        said: clip(signal?.content, 120),
        vehicle: intent?.model ? modelDisplayName(intent.brand ?? '', intent.model) : intent?.brand ? (getBrandInfo(intent.brand)?.brand_zh ?? null) : null,
        score: lead ? Math.round(lead.score) : null,
      },
    };
  }
  if (categoryId === 'replies') {
    const m = ctx.db.table('conversation_messages').get(itemId);
    if (!m || m.status !== 'draft') return null;
    const conv = ctx.db.table('conversations').get(m.conversation_id);
    const said = ctx.db.get<{ content: string }>(
      "SELECT content FROM conversation_messages WHERE conversation_id = ? AND direction = 'inbound' AND created_at <= ? ORDER BY created_at DESC LIMIT 1",
      m.conversation_id,
      m.created_at,
    );
    return { kind: 'reply', id: m.id, draft: m.content, customer_said: clip(said?.content, 160), account_name: nickname(conv?.account_id) };
  }
  if (categoryId === 'content') {
    const p = ctx.db.table('posts').get(itemId);
    if (!p || p.status !== 'IN_REVIEW') return null;
    return { kind: 'post', id: p.id, title: p.title || p.topic, excerpt: clip(p.body, 90) ?? '', image_count: Array.isArray(p.images) ? p.images.length : 0, account_name: nickname(p.account_id) };
  }
  if (categoryId === 'appointments') return { kind: 'appointment', id: itemId, detail: null };
  return null;
}

/** The queue with each item's inline payload, for the workspace (the plain queue stays light for counts). */
export function withInline(ctx: AppContext, queue: WorkCategory[]) {
  return queue.map((c) => ({ ...c, items: c.items.map((i) => ({ ...i, inline: inlineFor(ctx, c.id, i.id) })) }));
}
