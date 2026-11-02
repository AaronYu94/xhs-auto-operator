/** Preview performs reads only: no readiness probe, goal submission, audit or provider. */
import { ValidationError } from '../../core/errors.ts';
import { v } from '../../core/validate.ts';
import { prepareGoal } from '../../operator/goal-preparation.ts';
import { humanProblem } from '../humanize.ts';
import type { Router } from '../http.ts';
import type { ServerRuntime } from '../runtime.ts';
import { json, readBody, requireDealer } from './common.ts';

export const goalPreviewBody = v.object({ dealer_id: v.string({ min: 1 }), text: v.string({ min: 2, max: 500 }) });
export function registerGoalPreviewRoutes(router: Router, runtime: ServerRuntime): void {
  router.post('/api/goals/preview', async (rc) => {
    const input = await readBody(rc, goalPreviewBody);
    requireDealer(runtime.ctx, input.dealer_id);
    try { return json(prepareGoal(runtime.ctx, input.dealer_id, input.text)); }
    catch (err) {
      if (!(err instanceof ValidationError)) throw err;
      return json({ spec: null, queries: [], can_confirm: false, warnings: [{ code: 'scope_correction', field: 'text', message: humanProblem(err.message.slice((err.path || 'input').length + 2)), blocking: true }] });
    }
  });
}
