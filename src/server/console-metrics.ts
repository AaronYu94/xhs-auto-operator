/** Shared console metric definitions. Current stock, daily additions and work items are distinct quantities. */
import type { AppContext } from '../app/context.ts';
import { workQueueCount } from './work-queue.ts';
export const CURRENT_BUYER_WHERE = "suppressed=0 AND COALESCE(actor_type,'UNKNOWN')<>'DEALER_OR_SALES' AND stage NOT IN ('LOST','WON')";
export function currentBuyerCount(ctx: AppContext, dealerId: string): number {
  return Number(ctx.db.get<{n:number}>(`SELECT COUNT(*) AS n FROM leads WHERE dealer_id=? AND ${CURRENT_BUYER_WHERE}`, dealerId)?.n ?? 0);
}
export function consoleMetrics(ctx: AppContext, dealerId: string) {
  return { buyers_current: currentBuyerCount(ctx,dealerId), buyers_scope: '当前可跟进 · 排除勿扰、门店销售号及已结束客户', pending_items: workQueueCount(ctx,dealerId), pending_scope:ctx.automaticMessaging?.enabled ? '当前待办项 · 人工例外、内容审批及预约分别计数' : '当前待办项 · 审核、发送、接管及预约分别计数' };
}
