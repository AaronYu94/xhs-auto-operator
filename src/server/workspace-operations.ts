/** Read-only operational evidence for the home page, never a trigger for work. */
import type { AppContext } from '../app/context.ts';
import type { WorkflowRun, WorkflowStep } from '../core/types.ts';
import { localDateKey, startOfLocalDay, addDaysToKey, zonedTimeToUtc } from '../core/time.ts';
import { evaluateSchedule } from '../operator/scheduler.ts';
import { isRecentCheck } from './pages/connection-state.ts';
import { buildRunView } from './pages/run-view.ts';
import { WORKFLOW_LABEL, href } from './render.ts';
import { scrubInternals } from './humanize.ts';
import { getTaskLeadResults } from './lead-task-results.ts';
import { workerResultLines, presentWorkerTask } from './worker-results.ts';

export interface OperationsAttention {
  id: string; title: string; detail: string; href: string; kind: 'run' | 'account';
}
export interface OperationsUpcoming {
  id: string; title: string; status: 'running' | 'pending' | 'scheduled' | 'paused' | 'due' | 'invalid';
  at: string | null; detail: string; href: string;
}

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
    const qualified = total('qualified');
    const posts = total('posts_discovered');
    const facts = [qualified === null ? null : `${qualified} 位达到线索筛选条件`, posts === null ? null : `读取 ${posts} 篇公开笔记`].filter(Boolean);
    return facts.join(' · ');
  }
  const assignments = output('assign_leads');
  if (typeof assignments?.assigned === 'number') return `${assignments.assigned} 条线索已分配${typeof assignments.not_assigned === 'number' ? ` · ${assignments.not_assigned} 条待分配` : ''}`;
  const research = output('research_leads');
  if (typeof research?.researched === 'number') return `已研究 ${research.researched} 位客户的公开资料`;
  return null;
}

export function workspaceOperations(ctx: AppContext, dealerId: string, schedulerEnabled: boolean | null = null) {
  const dealer = ctx.db.table('dealers').get(dealerId)!;
  const timezone = dealer.settings.timezone || 'Asia/Shanghai';
  const now = ctx.clock.now();
  const start = startOfLocalDay(now, timezone).toISOString();
  const end = ctx.clock.iso();
  const count = (sql: string) => Number(ctx.db.get<{ n: number }>(sql, dealerId, start, end)?.n ?? 0);
  const recentIds = ctx.db.all<{ id: string }>('SELECT id FROM workflow_runs WHERE dealer_id = ? ORDER BY started_at DESC, id DESC LIMIT 20', dealerId);
  const runs = recentIds.map(r => ctx.db.table('workflow_runs').get(r.id)!);
  const present = (run: WorkflowRun) => {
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
    return {
      responsibility: task ? `worker:${task.worker_id}:${task.action}` : `${run.workflow}:${run.goal_id ?? 'scheduled'}`,
      id: run.id, title: worker ? `${worker.name} · 任务执行` : goal?.text ?? WORKFLOW_LABEL[run.workflow] ?? '运营任务',
      status: run.status, outcome: view.outcome, outcome_label: view.outcome_label, at: run.finished_at ?? run.started_at,
      summary: resultSummary ?? (summary ? scrubInternals(summary) : view.running ? null : '结果未记录'),
      business_link: (['lead_discovery','signal_processing'].includes(run.workflow) || steps.some(s=>['discover','research_leads','assign_leads','prepare_outreach'].includes(s.step_key))) || task && ['discovery','qualification'].includes(task.action) ? { label:'线索', href:href('/leads',{dealer:dealerId,workflow_run_id:run.id,closed:'1'}) } : ['content_publishing','account_planning'].includes(run.workflow) || task?.action==='draft' ? { label:'内容日历', href:href('/content',{dealer:dealerId}) } : run.workflow==='reply_processing' ? { label:'对话', href:href('/conversations',{dealer:dealerId}) } : null,
      href: href(`/system/runs/${run.id}`, { dealer: dealerId }),
      duration_ms: duration !== null && Number.isFinite(duration) && duration >= 0 ? duration : null,
      // SUCCEEDED can contain skipped work; an idle skip is not an exception.
      problem: taskView?.display_error ?? (view.tone === 'bad' || view.tone === 'warn' ? scrubInternals(view.advice ?? view.headline) : null),
    };
  };
  const presented = runs.map(present);
  const seen = new Set<string>();
  const latestByResponsibility = presented.filter(r => { if (seen.has(r.responsibility)) return false; seen.add(r.responsibility); return true; });
  const attention: OperationsAttention[] = latestByResponsibility.filter(r => r.problem && !runs.some(run => run.id === r.id && run.workflow === 'worker_manual_task' && ctx.db.table('worker_tasks').findOne({ workflow_run_id: run.id })?.status === 'QUEUED')).map(r => ({
    id: r.id, title: r.title, detail: `最近执行（${localDateKey(new Date(r.at), timezone)}）：${r.problem!}`, href: r.href, kind: 'run',
  }));
  for (const account of ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId })) {
    if (account.removed_at || account.status !== 'active' || account.auth_state !== 'requires_auth' || !isRecentCheck(account.auth_checked_at, now.getTime())) continue;
    attention.push({ id: account.id, title: account.nickname || '小红书账号', detail: isRecentCheck(account.auth_checked_at, now.getTime()) ? '需要扫码登录，请查看账号。' : account.auth_checked_at ? '登录待复检，操作前会再次校验。' : '尚未检测登录状态，请查看账号。', href: href('/accounts', { dealer: dealerId }) + '#account-' + encodeURIComponent(account.id), kind: 'account' });
  }
  const runningIds = ctx.db.all<{ id: string }>("SELECT id FROM workflow_runs WHERE dealer_id = ? AND status IN ('RUNNING','PENDING') ORDER BY started_at DESC LIMIT 10", dealerId);
  const upcoming: OperationsUpcoming[] = runningIds.map(r => {
    const run = ctx.db.table('workflow_runs').get(r.id)!;
    const item = presented.find(x => x.id === r.id) ?? present(run);
    return { id: item.id, title: item.title, status: run.status === 'PENDING' ? 'pending' : 'running', at: run.started_at, detail: item.summary ?? (run.status === 'PENDING' ? '任务已提交，等待执行。' : '任务正在执行。'), href: item.href };
  });
  const scheduled = ctx.db.table('schedules').findMany({ dealer_id: dealerId }).map(s => {
    const evaluation = evaluateSchedule(s, now, timezone);
    const enabled = schedulerEnabled === true && s.enabled;
    const status = !evaluation.valid ? 'invalid' : !enabled ? 'paused' : evaluation.due ? 'due' : 'scheduled';
    return {
      id: s.id, title: WORKFLOW_LABEL[s.workflow] ?? '运营任务', status,
      at: enabled && evaluation.valid ? evaluation.next_run_at?.toISOString() ?? null : null,
      detail: !evaluation.valid ? '排期格式无效，请检查设置。' : `${s.cron.startsWith('every:') ? `每 ${s.cron.slice(6)} 分钟` : `每日 ${s.cron}`} · ${!s.enabled ? '此任务已暂停' : schedulerEnabled === false ? '自动调度已关闭' : schedulerEnabled === null ? '调度状态未知' : evaluation.due ? '已到执行时间，等待调度' : '按门店时区排期'}`,
      href: href('/system', { dealer: dealerId }) + '#schedule',
    } as OperationsUpcoming;
  }).sort((a, b) => (a.at ?? 'z').localeCompare(b.at ?? 'z'));
  return {
    scheduler_enabled: schedulerEnabled,
    today: {
      date: localDateKey(now, timezone),
      leads_created: Number(ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM leads WHERE dealer_id = ? AND created_at >= ? AND created_at < ?', dealerId, start, (() => { const [y,m,d] = addDaysToKey(localDateKey(now, timezone), 1).split('-').map(Number); return zonedTimeToUtc(y,m,d,0,0,timezone).toISOString(); })())?.n ?? 0),
      content_created: count('SELECT COUNT(*) AS n FROM posts WHERE dealer_id = ? AND created_at >= ? AND created_at <= ?'),
      published: count("SELECT COUNT(*) AS n FROM posts WHERE dealer_id = ? AND status = 'PUBLISHED' AND published_at >= ? AND published_at <= ?"),
    },
    attention, attention_scope: '最近 20 次执行与当前账号登录状态',
    activity: presented.slice(0, 12).map(({ responsibility: _responsibility, ...item }) => ({ ...item, has_problem: Boolean(item.problem) })),
    upcoming: [...upcoming, ...scheduled],
  };
}
