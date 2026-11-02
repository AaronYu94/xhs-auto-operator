import { presentBusinessRun } from './business-history.ts';
/** Read-only operational evidence for the home page, never a trigger for work. */
import type { AppContext } from '../app/context.ts';
import type { WorkflowRun } from '../core/types.ts';
import { localDateKey, startOfLocalDay, addDaysToKey, zonedTimeToUtc } from '../core/time.ts';
import { evaluateSchedule } from '../operator/scheduler.ts';
import { isRecentCheck } from './pages/connection-state.ts';
import { WORKFLOW_LABEL, href } from './render.ts';

export interface OperationsAttention {
  id: string; title: string; detail: string; href: string; kind: 'run' | 'account';
}
export interface OperationsUpcoming {
  id: string; title: string; status: 'running' | 'pending' | 'scheduled' | 'paused' | 'due' | 'invalid';
  at: string | null; detail: string; href: string;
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
  const present = (run: WorkflowRun) => presentBusinessRun(ctx, dealerId, run);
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
