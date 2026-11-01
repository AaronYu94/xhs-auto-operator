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

export function hasAccountDuty(ctx: AppContext, accountId: string, duty: AccountDuty): boolean {
  if (ctx.workerScope) {
    try { ctx.workerScope.assert(duty, accountId); return true; } catch { return false; }
  }
  const account = ctx.db.table('xhs_accounts').get(accountId);
  return Boolean(account && !account.removed_at);
}

export function requireAccountDuty(ctx: AppContext, accountId: string, duty: AccountDuty): void {
  if (ctx.workerScope) { ctx.workerScope.assert(duty, accountId); return; }
  if (!hasAccountDuty(ctx, accountId, duty)) throw new PolicyError('account_duty_required', `账号不可用，无法执行「${DUTY_CATALOG.find(d => d.id === duty)!.name}」`);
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
