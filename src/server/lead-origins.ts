/** Durable per-observation search evidence. An old signal's query belongs only to its own search run. */
import type { AppContext } from '../app/context.ts';
import { WORKFLOW_LABEL } from './render.ts';
import { scrubInternals } from './humanize.ts';

export const LEAD_ORIGINS_SQL = `
 SELECT s.lead_id,s.id AS signal_id,h.workflow_run_id,
 coalesce(e.query_text,CASE WHEN r.workflow_run_id=h.workflow_run_id THEN q.text END) AS query_text,
 h.observed_at
 FROM workflow_signal_hits h JOIN lead_signals s ON s.id=h.signal_id
 JOIN leads l ON l.id=s.lead_id AND l.dealer_id=h.dealer_id
 JOIN workflow_runs w ON w.id=h.workflow_run_id AND w.dealer_id=l.dealer_id
 LEFT JOIN workflow_signal_searches e ON e.workflow_run_id=h.workflow_run_id AND e.signal_id=h.signal_id
 LEFT JOIN search_runs r ON r.id=s.search_run_id AND r.dealer_id=l.dealer_id
 LEFT JOIN search_queries q ON q.id=s.query_id AND q.dealer_id=l.dealer_id
 UNION ALL
 SELECT s.lead_id,s.id,NULL,q.text,s.created_at FROM lead_signals s JOIN leads l ON l.id=s.lead_id
 LEFT JOIN search_queries q ON q.id=s.query_id AND q.dealer_id=l.dealer_id
 WHERE NOT EXISTS (SELECT 1 FROM workflow_signal_hits h WHERE h.signal_id=s.id AND h.dealer_id=l.dealer_id)`;

export interface LeadOrigin { signal_id: string; workflow_run_id: string | null; query_text: string | null; observed_at: string; task_title: string | null; task_started_at: string | null }
export function taskTitle(ctx: AppContext, run: { goal_id: string | null; workflow: string }): string {
  const goal = run.goal_id ? ctx.db.table('operator_goals').get(run.goal_id) : null;
  return scrubInternals(goal?.text ?? WORKFLOW_LABEL[run.workflow] ?? '线索任务');
}
export function leadOrigins(ctx: AppContext, dealerId: string, leadId: string, runId?: string, term?: string, goalId?: string): LeadOrigin[] {
  return ctx.db.all<LeadOrigin>(`SELECT o.*,NULL AS task_title,NULL AS task_started_at FROM (${LEAD_ORIGINS_SQL}) o
   JOIN leads l ON l.id=o.lead_id WHERE l.dealer_id=? AND l.id=?
   ${runId ? 'AND o.workflow_run_id=?' : ''} ${term ? 'AND o.query_text=?' : ''}
   ${goalId ? 'AND o.workflow_run_id IN (SELECT id FROM workflow_runs WHERE dealer_id=? AND goal_id=?)' : ''}
   ORDER BY o.observed_at ASC,o.signal_id,o.query_text`, dealerId,leadId,...(runId ? [runId] : []),...(term ? [term] : []),...(goalId ? [dealerId,goalId] : []))
    .map(o => { const run = o.workflow_run_id ? ctx.db.table('workflow_runs').get(o.workflow_run_id) : null; return { ...o, task_title: run ? taskTitle(ctx,run) : null,task_started_at: run?.started_at ?? null }; });
}
