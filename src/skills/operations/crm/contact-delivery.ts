import type { AppContext } from '../../../app/context.ts';
import { ValidationError } from '../../../core/errors.ts';

export interface ContactDelivery { lead_id: string; salesperson: string; accepted_at: string | null; revision: number; updated_at: string }
export function contactDelivery(ctx: AppContext, leadId: string): ContactDelivery | null {
  return ctx.db.get<ContactDelivery>('SELECT * FROM lead_contact_deliveries WHERE lead_id=?', leadId) ?? null;
}
/** Human follow-up bookkeeping only. Never changes messaging ownership, contacts or send authority. */
export function deliverContacts(ctx: AppContext, dealerId: string, items: { id: string; revision: number }[], action: 'assign' | 'accept' | 'reopen', salesperson: string, actor: string): number {
  if (!items.length || items.length > 100 || new Set(items.map(i => i.id)).size !== items.length) throw new ValidationError('items', '请选择 1–100 个不同客户');
  const name = salesperson.trim();
  if (action === 'assign' && (!name || name.length > 80)) throw new ValidationError('salesperson', '请填写销售姓名（最多 80 字）');
  return ctx.db.tx(() => {
    const rows = items.map(item => {
      const lead = ctx.db.table('leads').require(item.id);
      if (lead.dealer_id !== dealerId || !(lead.contact.phone?.trim() || lead.contact.wechat?.trim())) throw new ValidationError('items', '只能处理当前门店已留资的客户');
      const old = contactDelivery(ctx, item.id);
      if ((old?.revision ?? 0) !== item.revision) throw new ValidationError('revision', '客户接手状态已更新，请刷新后重新选择');
      return { item, old };
    });
    for (const { item, old } of rows) {
      const nextName = action === 'assign' ? name : old?.salesperson || actor.replace(/^operator:/, '');
      const accepted = action === 'accept' ? old?.accepted_at || ctx.clock.iso() : null;
      if (old && old.salesperson === nextName && old.accepted_at === accepted) continue;
      ctx.db.run(`INSERT INTO lead_contact_deliveries(lead_id,salesperson,accepted_at,revision,updated_at) VALUES(?,?,?,?,?)
        ON CONFLICT(lead_id) DO UPDATE SET salesperson=excluded.salesperson,accepted_at=excluded.accepted_at,revision=excluded.revision,updated_at=excluded.updated_at`, item.id,nextName,accepted,(old?.revision ?? 0)+1,ctx.clock.iso());
      ctx.audit.event({ actor, action: 'lead.contact_delivery_updated', entity_type: 'lead', entity_id: item.id, details: { operation: action, salesperson: nextName, accepted_at: accepted } });
    }
    return rows.length;
  });
}
export function csvCell(value: string): string {
  const safe = /^[\s]*[=+@\-\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}
