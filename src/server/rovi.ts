import type { AppContext } from '../app/context.ts';
import { workQueue } from './work-queue.ts';
export { ROVI_JS } from './rovi-js.ts';

/** What Rovi says is waiting on a person: the same queue as 待我处理, counts only. */
export function roviSummary(ctx: AppContext, dealerId: string) {
  const query = '?dealer=' + encodeURIComponent(dealerId);
  const queue = workQueue(ctx, dealerId).filter(q => q.count > 0).map(q => ({
    id: q.id, title: q.title, count: q.count,
    href: q.count === 1 && q.items[0] ? q.items[0].href : '/workspace' + query + '#attention',
  }));
  return { pending_total: queue.reduce((n, q) => n + q.count, 0), queue };
}

export const ROVI_SCRIPT = '<script src="/assets/rovi.js" defer></script>';
