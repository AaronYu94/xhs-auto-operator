import { v } from '../../core/validate.ts';
import { reviewOutreachBatch } from '../../skills/sales/outreach/index.ts';
import type { Router } from '../http.ts';
import type { ServerRuntime } from '../runtime.ts';
import { json, readBody, requireDealer } from './common.ts';
const body = v.object({ dealer_id: v.string({ min: 1, max: 200 }), action: v.literal(['approve', 'reject']), items: v.array(v.object({ id: v.string({ min: 1, max: 200 }), expected_updated_at: v.string({ min: 1, max: 100 }), snapshot_token: v.string({ min: 64, max: 64, pattern: /^[a-f0-9]{64}$/ }) }), { min: 1, max: 50 }) });
export function registerOutreachBatchRoutes(router: Router, runtime: ServerRuntime): void {
  router.post('/api/outreach/batch-review', async rc => {
    const input = await readBody(rc, body);
    requireDealer(runtime.ctx, input.dealer_id);
    return json({ results: await reviewOutreachBatch(runtime.ctx, input.dealer_id, input.items, input.action, rc.actor) });
  });
}
