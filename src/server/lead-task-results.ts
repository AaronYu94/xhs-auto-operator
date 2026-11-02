/** Task results use observed signals, never a time-based guess at attribution. */
import type { AppContext } from '../app/context.ts';
import { NotFoundError } from '../core/errors.ts';

export function getTaskLeadResults(ctx: AppContext, dealerId: string, workflowRunId: string): {
  lead_ids: string[]; new_lead_ids: string[]; repeated_lead_ids: string[]; unattributed_count: number;
} {
  const run = ctx.db.table('workflow_runs').get(workflowRunId);
  if (!run || run.dealer_id !== dealerId) throw new NotFoundError('workflow_run', workflowRunId);
  const rows = ctx.db.all<{ lead_id: string; is_new: number | null }>(
    `SELECT s.lead_id, CASE WHEN MAX(h.is_new)=1 THEN 1 WHEN COUNT(*)>COUNT(h.is_new) THEN NULL ELSE 0 END AS is_new FROM workflow_signal_hits h
     JOIN lead_signals s ON s.id=h.signal_id JOIN leads l ON l.id=s.lead_id
     WHERE h.workflow_run_id=? AND h.dealer_id=? AND l.dealer_id=? GROUP BY s.lead_id ORDER BY s.lead_id`,
    workflowRunId, dealerId, dealerId);
  // Old runs may report touched IDs without retaining a signal-level association. Expose that gap explicitly.
  const reported = new Set<string>();
  for (const step of ctx.db.table('workflow_steps').findMany({ run_id: workflowRunId })) {
    const ids = step.output?.leads_touched;
    if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string' && ctx.db.table('leads').get(id)?.dealer_id === dealerId) reported.add(id);
  }
  const known = new Set(rows.map(r => r.lead_id));
  return { lead_ids: [...new Set([...known, ...reported])], new_lead_ids: rows.filter(r => r.is_new).map(r => r.lead_id),
    repeated_lead_ids: rows.filter(r => r.is_new === 0).map(r => r.lead_id),
    unattributed_count: rows.filter(r => r.is_new === null).length + [...reported].filter(id => !known.has(id)).length };
}
