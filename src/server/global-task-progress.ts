import type { AppContext } from '../app/context.ts';
import type { WorkerTask } from '../core/types.ts';
import { WORKER_ACTIONS } from '../operator/workers.ts';
import { workerResultLines, workerDisplayError } from './worker-results.ts';
import { scrubInternals } from './humanize.ts';
export { GLOBAL_TASK_JS } from './global-task-js.ts';

/** Read-only dealer projection. Execution, recovery and approval remain with their existing owners. */
export function globalTaskProgress(ctx: AppContext, dealerId: string) {
  const rows = ctx.db.all<WorkerTask & { output: string; name: string; account_name: string; started_at: string | null }>(`SELECT t.*,w.name,a.nickname AS account_name,r.started_at FROM worker_tasks t JOIN workers w ON w.id=t.worker_id LEFT JOIN xhs_accounts a ON a.id=t.account_id AND a.dealer_id=w.dealer_id LEFT JOIN workflow_runs r ON r.id=t.workflow_run_id WHERE w.dealer_id=? AND (t.status IN ('QUEUED','RUNNING') OR t.updated_at>=?) ORDER BY CASE WHEN t.status='RUNNING' THEN 0 WHEN t.status='QUEUED' THEN 1 ELSE 2 END,t.updated_at DESC LIMIT 50`, dealerId, new Date(ctx.clock.now().getTime() - 86400000).toISOString());
  return rows.map(row => {
    const output = typeof row.output === 'string' ? JSON.parse(row.output) : row.output;
    const task = { ...row, output };
    const query = '?dealer=' + encodeURIComponent(dealerId);
    const detail = '/workers/' + encodeURIComponent(row.worker_id) + query + '&view=history#task-' + encodeURIComponent(row.id);
    let resultHref = detail, resultLabel = row.status === 'FAILED' ? '查看原因' : '查看结果';
    if (row.action === 'draft' && row.target_id && ctx.db.table('posts').get(row.target_id)?.dealer_id === dealerId) {
      resultHref = '/content/posts/' + encodeURIComponent(row.target_id) + query;
      resultLabel = row.status === 'SUCCEEDED' ? '查看草稿' : '查看已有草稿';
    }
    if (row.action === 'qualification' && row.target_id && ctx.db.table('leads').get(row.target_id)?.dealer_id === dealerId) {
      resultHref = '/leads/' + encodeURIComponent(row.target_id) + query;
      resultLabel = '查看客户';
    }
    if (row.status === 'FAILED' && /登录|扫码|授权.*过期/.test(row.error ?? '') && ctx.db.table('xhs_accounts').get(row.account_id)?.dealer_id === dealerId) {
      resultHref = '/accounts' + query + '#account-' + encodeURIComponent(row.account_id);
      resultLabel = '重新连接账号';
    }
    return {
      id: row.id, worker_id: row.worker_id, action: row.action, status: row.status,
      name: scrubInternals(row.name), account_name: scrubInternals(row.account_name || '账号已移除'),
      label: WORKER_ACTIONS.find(a => a.id === row.action)?.label ?? '执行任务',
      created_at: row.created_at, updated_at: row.updated_at, started_at: row.started_at,
      result_lines: row.status === 'SUCCEEDED' ? workerResultLines(row.action, output) : [],
      error: row.status === 'FAILED' ? workerDisplayError(task.error) : null,
      recovering: row.status === 'FAILED' && /服务恢复中/.test(task.error ?? '') && task.attempts < 3,
      detail_href: detail, result_href: resultHref, result_label: resultLabel,
    };
  });
}
export const GLOBAL_TASK_SCRIPT = '<script src="/assets/global-task-progress.js" defer></script>';
