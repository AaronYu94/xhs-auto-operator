/** Bounded acquisition executions; only the visible page receives business presentation. */
import type { AppContext } from '../app/context.ts';
import { presentBusinessRun } from './business-history.ts';
import { getTaskLeadResults } from './lead-task-results.ts';

export function leadTaskBatches(ctx: AppContext, dealerId: string, query: URLSearchParams) {
  const search = (query.get('task_q') ?? '').trim().slice(0, 300);
  const state = query.get('task_state') ?? '';
  const offset = Math.min(1000000, Math.max(0, Math.floor(Number(query.get('task_offset')) || 0)));
  const limit = 10;
  const where = [`w.dealer_id=?`, `(w.workflow='lead_discovery' OR json_extract(w.input,'$.goal_type')='lead_generation' OR json_extract(g.spec,'$.type')='lead_generation' OR EXISTS (SELECT 1 FROM workflow_steps s WHERE s.run_id=w.id AND s.step_key='discover') OR EXISTS (SELECT 1 FROM workflow_signal_hits h WHERE h.workflow_run_id=w.id AND h.dealer_id=w.dealer_id))`];
  const params: string[] = [dealerId];
  if (search) { where.push(`coalesce(g.text,CASE WHEN w.workflow='lead_discovery' THEN '线索发现' ELSE '线索任务' END) LIKE ? ESCAPE '\\'`); params.push('%'+search.replace(/[\\%_]/g,'\\$&')+'%'); }
  if (['PENDING','RUNNING','SUCCEEDED','FAILED','CANCELLED'].includes(state)) { where.push('w.status=?'); params.push(state); }
  const from = `FROM workflow_runs w LEFT JOIN operator_goals g ON g.id=w.goal_id AND g.dealer_id=w.dealer_id WHERE ${where.join(' AND ')}`;
  const total = ctx.db.get<{n:number}>(`SELECT COUNT(*) n ${from}`,...params)?.n ?? 0;
  const ids = ctx.db.all<{id:string}>(`SELECT w.id ${from} ORDER BY w.started_at DESC,w.id DESC LIMIT ? OFFSET ?`,...params,limit,offset);
  const items = ids.map(({id}) => {
    const run = ctx.db.table('workflow_runs').require(id);
    return {...presentBusinessRun(ctx,dealerId,run), customer_count:getTaskLeadResults(ctx,dealerId,id).lead_ids.length};
  });
  return {items,total,offset,limit,search,state};
}
