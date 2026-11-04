/** Dealer-scoped business history. T1 outcomes and T3 distinct lead evidence stay authoritative. */
import type { AppContext } from '../app/context.ts';
import type { WorkflowRun, WorkflowStep } from '../core/types.ts';
import { addDaysToKey, zonedTimeToUtc } from '../core/time.ts';
import { workflowCancellation } from '../operator/workflow-engine.ts';
import { buildRunView } from './pages/run-view.ts';
import { WORKFLOW_LABEL, href } from './render.ts';
import { scrubInternals } from './humanize.ts';
import { getTaskLeadResults } from './lead-task-results.ts';
import { workerResultLines, presentWorkerTask } from './worker-results.ts';

import { NotFoundError, ValidationError } from '../core/errors.ts';
/** Prefer business outputs over intermediate pipeline diagnostics. Missing counts remain missing. */
function keyOutcomes(steps: WorkflowStep[]): string | null {
  const output = (key: string) => steps.find(s => s.step_key === key && s.status === 'SUCCEEDED')?.output;
  const publish = output('publish_due');
  if (typeof publish?.published === 'number') return `${publish.published} 篇已发布${typeof publish.ready_to_publish === 'number' ? ` · ${publish.ready_to_publish} 篇待发布` : ''}`;
  const outreach = output('prepare_outreach');
  if (typeof outreach?.prepared === 'number') {
    const states = outreach.by_status as Record<string, unknown> | undefined;
    return `${outreach.prepared} 条私信草稿${typeof states?.READY_FOR_REVIEW === 'number' ? ` · ${states.READY_FOR_REVIEW} 条待审核` : ''}`;
  }
  const discovery = output('discover');
  if (Array.isArray(discovery?.runs) && discovery.runs.length) {
    const runs = discovery.runs as Record<string, unknown>[];
    const total = (key: string) => runs.every(r => typeof r[key] === 'number') ? runs.reduce((n,r) => n + (r[key] as number), 0) : null;
    const posts = total('posts_discovered');
    const facts = [runs.some(r=>typeof r.qualified === 'number') ? '历史客户去重结果未记录' : null, posts === null ? null : `读取 ${posts} 篇公开笔记（含搜索间重复）`].filter(Boolean);
    return facts.join(' · ');
  }
  const assignments = output('assign_leads');
  if (typeof assignments?.assigned === 'number') return `${assignments.assigned} 条线索已分配${typeof assignments.not_assigned === 'number' ? ` · ${assignments.not_assigned} 条待分配` : ''}`;
  const research = output('research_leads');
  if (typeof research?.researched === 'number') return `已研究 ${research.researched} 位客户的公开资料`;
  return null;
}

export const BUSINESS_TYPES = { prospecting: '寻客', content: '内容', research: '研究', operations: '其他运营' } as const;
export const BUSINESS_OUTCOMES = { pending:'等待执行', running:'执行中', completed:'已完成', partial:'部分完成', blocked:'受阻', failed:'失败', cancelled:'已取消' } as const;
function businessType(run: WorkflowRun, steps: WorkflowStep[], action?: string): keyof typeof BUSINESS_TYPES {
  if (['lead_discovery','signal_processing'].includes(run.workflow) || ['discovery','qualification'].includes(action ?? '') || run.input.goal_type === 'lead_generation') return 'prospecting';
  if (['account_planning','content_publishing','performance_collection'].includes(run.workflow) || ['draft','voice'].includes(action ?? '') || run.input.goal_type === 'content_campaign') return 'content';
  if (run.workflow === 'market_research' || action === 'research') return 'research';
  if (run.workflow === 'goal_execution' && steps.some(s => s.step_key === 'discover')) return 'prospecting';
  return 'operations';
}
export function presentBusinessRun(ctx: AppContext, dealerId: string, run: WorkflowRun) {
  const steps = ctx.db.table('workflow_steps').findMany({ run_id: run.id }, { orderBy: 'seq' });
  const view = buildRunView(run, steps, [], false);
  const task = ctx.db.table('worker_tasks').findOne({ workflow_run_id: run.id });
  const worker = task ? ctx.db.table('workers').get(task.worker_id) : null;
  const taskView = task ? presentWorkerTask(task) : null;
  const summary = task ? workerResultLines(task.action, task.output).slice(0,2).join(' · ') : keyOutcomes(steps) ?? view.steps.find(s => s.summary)?.summary;
  const goal = run.goal_id ? ctx.db.table('operator_goals').get(run.goal_id) : null;
  const results = getTaskLeadResults(ctx, dealerId, run.id);
  const resultSummary = results.lead_ids.length ? `新增 ${results.new_lead_ids.length} 位 · 重复命中 ${results.repeated_lead_ids.length} 位${results.unattributed_count ? ` · ${results.unattributed_count} 位历史来源未记录` : ''}` : results.unattributed_count ? '历史来源未记录' : null;
  const duration = run.finished_at ? Date.parse(run.finished_at) - Date.parse(run.started_at) : null;
  const problem = taskView?.display_error ?? (view.tone === 'bad' || view.tone === 'warn' ? scrubInternals(view.advice ?? view.headline) : null);
  const businessLink = (['lead_discovery','signal_processing'].includes(run.workflow) || steps.some(s=>['discover','research_leads','assign_leads','prepare_outreach'].includes(s.step_key))) || task && ['discovery','qualification'].includes(task.action) ? { label:'线索', href:href('/leads',{dealer:dealerId,workflow_run_id:run.id,closed:'1'}) } : ['content_publishing','account_planning'].includes(run.workflow) || task?.action==='draft' ? { label:'内容日历', href:href('/content',{dealer:dealerId}) } : run.workflow==='reply_processing' ? { label:'对话', href:href('/conversations',{dealer:dealerId}) } : null;
  const detailLink = {label:'查看执行记录',href:href(`/system/runs/${run.id}`,{dealer:dealerId})};
  // Use recorded blocker evidence, never infer an account failure from empty results.
  const blocker = [run.error, task?.error, ...steps.filter(s=>s.status === 'SKIPPED' || s.status === 'FAILED').map(s=>[s.error,JSON.stringify(s.output)].join(' '))].join(' ');
  const connectionBlocked = Boolean(problem) && /requires_auth|unavailable|未登录|需要登录|登录.*(?:过期|失效)|扫码|连接.*(?:失败|不可用)|not logged|login required|authentication/i.test(blocker);
  const accountId = typeof run.input.account_id === 'string' ? run.input.account_id : null;
  const account = accountId ? ctx.db.table('xhs_accounts').get(accountId) : null;
  const repair = {label:'检查账号连接',href:href('/accounts',{dealer:dealerId}) + (account?.dealer_id === dealerId ? '#account-'+encodeURIComponent(account.id) : '')};
  const nextAction = connectionBlocked ? repair : problem ? task ? {label:'管理分工任务',href:href(`/workers/${task.worker_id}`,{dealer:dealerId})} : detailLink : businessLink ?? detailLink;
  return {
    responsibility: task ? `worker:${task.worker_id}:${task.action}` : `${run.workflow}:${run.goal_id ?? 'scheduled'}`,
    id: run.id, title: worker ? `${scrubInternals(worker.name)} · 任务执行` : (goal?.text ? scrubInternals(goal.text) : null) ?? WORKFLOW_LABEL[run.workflow] ?? '运营任务',
    cancellation: workflowCancellation(run),
    started_at: run.started_at, finished_at: run.finished_at, business_type: businessType(run, steps, task?.action), status: run.status, outcome: view.outcome, outcome_label: view.outcome_label, at: run.finished_at ?? run.started_at,
    summary: resultSummary ?? (summary ? scrubInternals(summary) : view.running ? null : '结果未记录'),
    new_count: results.new_lead_ids.length, repeated_count: results.repeated_lead_ids.length, unattributed_count: results.unattributed_count,
    business_link: businessLink,
    next_action: nextAction,
    href: href(`/system/runs/${run.id}`, { dealer: dealerId }),
    duration_ms: duration !== null && Number.isFinite(duration) && duration >= 0 ? duration : null,
    // SUCCEEDED can contain skipped work; an idle skip is not an exception.
    problem,
  };
}

export function businessHistory(ctx: AppContext, dealerId: string, query = new URLSearchParams()) {
  const dealer = ctx.db.table('dealers').get(dealerId);
  if (!dealer) throw new NotFoundError('dealer', dealerId);
  const type = query.get('business_type') || '';
  const outcome = query.get('outcome') || '';
  const attention = query.get('needs_attention') || '';
  if (type && !Object.hasOwn(BUSINESS_TYPES,type)) throw new ValidationError('business_type', '请选择有效的业务类型');
  if (outcome && !Object.hasOwn(BUSINESS_OUTCOMES,outcome)) throw new ValidationError('outcome', '请选择有效的业务结果');
  if (attention && !['0','1'].includes(attention)) throw new ValidationError('needs_attention', '请选择有效的处理状态');
  const number = (key: string, fallback: number, max: number) => {
    const value = query.get(key);
    if (!value) return fallback;
    if (!/^\d+$/.test(value) || Number(value) > max || (key === 'limit' && Number(value) < 1)) throw new ValidationError(key, '分页范围无效');
    return Number(value);
  };
  const limit = number('limit',20,100), offset = number('offset',0,Number.MAX_SAFE_INTEGER);
  const date = (key: string) => {
    const value = query.get(key) || '';
    if (value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(value+'T00:00:00Z').toISOString().slice(0,10) !== value)) throw new ValidationError(key, '开始日期无效');
    return value;
  };
  const from = date('from'), to = date('to');
  if (from && to && from > to) throw new ValidationError('to','结束日期不能早于开始日期');
  const conditions = ['dealer_id = ?'];
  const values: string[] = [dealerId];
  const boundary = (value: string) => { const [y,m,d] = value.split('-').map(Number); return zonedTimeToUtc(y,m,d,0,0,dealer.settings.timezone || 'Asia/Shanghai').toISOString(); };
  if (from) { conditions.push('started_at >= ?'); values.push(boundary(from)); }
  if (to) { conditions.push('started_at < ?'); values.push(boundary(addDaysToKey(to,1))); }
  // Outcomes depend on persisted steps. Evaluate every scoped candidate before counting/paging.
  const rows = ctx.db.all<{id:string}>(`SELECT id FROM workflow_runs WHERE ${conditions.join(' AND ')} ORDER BY started_at DESC, id DESC`, ...values).map(({id}) => presentBusinessRun(ctx,dealerId,ctx.db.table('workflow_runs').get(id)!)).map(item => ({...item, has_problem: Boolean(item.problem), needs_attention: ['partial','blocked','failed'].includes(item.outcome) || Boolean(item.problem)})).filter(item => (!type || item.business_type === type) && (!outcome || item.outcome === outcome) && (!attention || item.needs_attention === (attention === '1')));
  const back = new URLSearchParams(query); back.set('dealer',dealerId); back.delete('dealer_id');
  const returnTo = `/system?${back.toString()}#tasks`;
  return { items: rows.slice(offset,offset+limit).map(item => ({...item, href:href(`/system/runs/${item.id}`, {dealer:dealerId,return_to:returnTo})})), total: rows.length, limit, offset }; 
}
