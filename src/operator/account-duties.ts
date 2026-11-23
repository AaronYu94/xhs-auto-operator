import type { AppContext } from '../app/context.ts';
import type { AccountDuty } from '../core/types.ts';
import { PolicyError, ValidationError } from '../core/errors.ts';

export const DUTY_CATALOG = [
  { id: 'discovery', name: '寻找客户', description: '研究公开内容，发现并评估购车线索', skills: ['xhs-research', 'lead-discovery', 'lead-scoring'] },
  { id: 'content', name: '内容运营', description: '学习风格、规划选题、起草并审核内容', skills: ['account-voice', 'content-planning', 'post-generation', 'content-review'] },
  { id: 'sales', name: '销售跟进', description: '判断需求、准备回复、安排跟进与预约', skills: ['qualification', 'conversation', 'follow-up', 'appointment'] },
] as const;

export function parseDuties(value: unknown): AccountDuty[] {
  if (!Array.isArray(value) || value.some(x => !DUTY_CATALOG.some(d => d.id === x))) throw new ValidationError('duties', '请选择有效的运营职责');
  return [...new Set(value)] as AccountDuty[];
}

/** Explicit sales authority for inbox/automatic work, with a compatibility path for manual legacy work. */
export function hasSalesAuthorization(ctx: AppContext, accountId: string, explicit = true): boolean {
  const account = ctx.db.table('xhs_accounts').get(accountId);
  if (!account || account.removed_at) return false;
  if (ctx.workerScope) {
    try { ctx.workerScope.assert('sales', accountId); return true; } catch { return false; }
  }
  const grants = ctx.db.all<{ status: string; sales: number }>(`
    SELECT w.status, EXISTS (SELECT 1 FROM json_each(w.duties) WHERE value = 'sales') AS sales
    FROM worker_account_grants g JOIN workers w ON w.id = g.worker_id
    WHERE g.account_id = ? AND w.dealer_id = ?`, accountId, account.dealer_id);
  if (grants.some(grant => grant.status === 'active' && grant.sales)) return true;
  if (grants.length) return false;
  const wasManaged = ctx.db.table('workers').get(`wrk_legacy_${accountId}`) ||
    ctx.db.get(`SELECT 1 FROM audit_events e JOIN workers w ON w.id = e.entity_id
      WHERE w.dealer_id = ? AND e.entity_type = 'worker' AND e.action IN ('worker.created', 'worker.updated')
        AND EXISTS (SELECT 1 FROM json_each(e.details, '$.account_ids') WHERE value = ?) LIMIT 1`, account.dealer_id, account.id);
  if (wasManaged) return false;
  // Retain pre-Worker permissions for accounts with no Worker configuration.
  return account.duties?.includes('sales') ?? !explicit;
}

export function hasAccountDuty(ctx: AppContext, accountId: string, duty: AccountDuty): boolean {
  if (duty === 'sales') return hasSalesAuthorization(ctx, accountId, Boolean(ctx.automaticMessaging?.enabled));
  if (ctx.workerScope) {
    try { ctx.workerScope.assert(duty, accountId); return true; } catch { return false; }
  }
  const account = ctx.db.table('xhs_accounts').get(accountId);
  return Boolean(account && !account.removed_at);
}

export function requireAccountDuty(ctx: AppContext, accountId: string, duty: AccountDuty): void {
  if (ctx.workerScope) { ctx.workerScope.assert(duty, accountId); return; }
  if (!hasAccountDuty(ctx, accountId, duty)) throw new PolicyError('account_duty_required', `账号不可用或缺少「${DUTY_CATALOG.find(d => d.id === duty)!.name}」职责`);
}

export function setAccountDuties(ctx: AppContext, accountId: string, value: unknown, actor: string) {
  const account = ctx.db.table('xhs_accounts').require(accountId);
  if (account.removed_at) throw new PolicyError('account_removed', '已移除的账号不能分配职责');
  const duties = parseDuties(value);
  return ctx.db.tx(() => {
    const updated = ctx.db.table('xhs_accounts').update(accountId, { duties });
    syncLegacyDutyWorker(ctx, accountId, duties);
    ctx.audit.event({ actor, action: 'account.duties_updated', entity_type: 'xhs_account', entity_id: accountId, details: { duties } });
    return updated;
  });
}

/** Compatibility API writes retained metadata and a paused worker; it never resumes execution. */
export function syncLegacyDutyWorker(ctx: AppContext, accountId: string, duties: AccountDuty[]): void {
  const account = ctx.db.table('xhs_accounts').require(accountId);
  const id = `wrk_legacy_${accountId}`;
  const existing = ctx.db.table('workers').get(id);
  if (existing) ctx.db.table('workers').update(id, { duties, status: 'paused' });
  else {
    ctx.db.table('workers').insert({ id, dealer_id: account.dealer_id, name: `${account.nickname} · 原职责`, instructions: '从账号职责迁移；启用前请检查配置', duties, status: 'paused', forked_from_id: null, created_at: ctx.clock.iso(), updated_at: ctx.clock.iso() });
    ctx.db.table('worker_account_grants').insert({ id: `wgr_legacy_${accountId}`, worker_id: id, account_id: accountId, created_at: ctx.clock.iso() });
  }
}
