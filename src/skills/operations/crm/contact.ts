import { createHash } from 'node:crypto';
import type { AppContext } from '../../../app/context.ts';
import type { Lead } from '../../../core/types.ts';
import { AppError, NotFoundError, ValidationError } from '../../../core/errors.ts';
import { newId } from '../../../core/ids.ts';
import { isSuppressed, isTerminalStage, transitionLead } from './index.ts';

type Field = 'phone' | 'wechat';
export function contactVersion(lead: Lead): string {
  return createHash('sha256').update(JSON.stringify(lead.contact)).digest('hex');
}
/** Current contact truth; historical conversation slots never restore a corrected field. */
export function updateLeadContact(ctx: AppContext, leadId: string, patch: { phone?: string | null; wechat?: string | null }, options: {
  dealer_id: string; actor: string; reason: string; source: 'conversation' | 'juguang' | 'operator';
  reference?: string; provided_at?: string; expected_updated_at?: string; expected_contact_version?: string;
}): Lead {
  return ctx.db.tx(() => {
    let lead = ctx.db.table('leads').get(leadId);
    if (!lead || lead.dealer_id !== options.dealer_id) throw new NotFoundError('lead', leadId);
    if (options.source === 'operator' && (options.expected_updated_at !== lead.updated_at || options.expected_contact_version !== contactVersion(lead))) {
      throw new AppError('contact_conflict', '联系方式已被更新。你的输入仍保留，请重新打开客户记录核对后再保存。', 409);
    }
    if (!options.reason.trim() || options.reason.length > 300) throw new ValidationError('reason', '请填写更正原因（最多300字）');
    if (options.source === 'conversation') {
      const message = options.reference ? ctx.db.table('conversation_messages').get(options.reference) : undefined;
      const conversation = message ? ctx.db.table('conversations').get(message.conversation_id) : undefined;
      if (!message || message.direction !== 'inbound' || conversation?.lead_id !== lead.id) throw new ValidationError('reference', '来源消息不属于当前客户');
    }
    const contact = structuredClone(lead.contact ?? {});
    contact.provenance ??= {};
    contact.rejected_values ??= {};
    const changes: Record<string, unknown> = {};
    for (const field of ['phone', 'wechat'] as const) {
      if (!(field in patch)) continue;
      const raw = patch[field];
      const value = raw === null ? undefined : field === 'phone' ? raw?.replace(/[\s-]/g, '') : raw?.trim();
      if (raw !== null && (!value || !(field === 'phone' ? /^1[3-9]\d{9}$/ : /^(?:[a-zA-Z][a-zA-Z0-9_-]{5,19}|1[3-9]\d{9}|wxid_[a-zA-Z0-9_-]+)$/).test(value))) throw new ValidationError(field, field === 'phone' ? '请输入有效的手机号码' : '请输入有效的微信号');
      if (options.source !== 'operator' && value && contact.rejected_values[field]?.includes(value)) continue;
      const before = contact[field];
      if (before === value) continue;
      const oldSource = contact.provenance[field] ?? (before ? { source: 'legacy', provided_at: contact.provided_at, reference: contact.source_message_id } : null);
      if (options.source === 'operator' && before) contact.rejected_values[field] = [...new Set([...(contact.rejected_values[field] ?? []), before])];
      if (value === undefined) delete contact[field]; else contact[field] = value;
      contact.provenance[field] = { source: options.source, recorded_at: ctx.clock.iso(), ...(options.provided_at ? { provided_at: options.provided_at } : {}), ...(options.reference ? { reference: options.reference } : {}), actor: options.actor, reason: options.reason };
      changes[field] = { before: before ?? null, after: value ?? null, before_provenance: oldSource, after_provenance: contact.provenance[field] };
    }
    if (!Object.keys(changes).length) return lead;
    // Retain provenance of untouched legacy fields before replacing shared metadata.
    for (const field of ['phone', 'wechat'] as const) if (contact[field] && !contact.provenance[field]) contact.provenance[field] = { source: 'legacy', recorded_at: ctx.clock.iso(), actor: '', reason: '历史记录，来源未独立核实', ...(lead.contact.provided_at ? { provided_at: lead.contact.provided_at } : {}) };
    delete contact.source_message_id;
    delete contact.provided_at;
    if (options.source === 'conversation') { contact.source_message_id = options.reference; contact.provided_at = options.provided_at; }
    contact.revision = newId('evt');
    lead = ctx.db.table('leads').update(lead.id, { contact });
    ctx.audit.event({ actor: options.actor, action: 'lead.contact_updated', entity_type: 'lead', entity_id: lead.id, details: { source: options.source, reason: options.reason, changes } });
    if ((contact.phone || contact.wechat) && !lead.suppressed && !isSuppressed(ctx, lead.platform_user_id) && !isTerminalStage(lead.stage)) lead = transitionLead(ctx, lead.id, 'CONTACT_ACQUIRED', { reason: options.reason, actor: options.actor }).lead;
    return lead;
  });
}
