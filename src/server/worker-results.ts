import type { WorkerTask } from '../core/types.ts';
import { humanProblem, scrubInternals } from './humanize.ts';

/** Server presentation of recorded skill output, shared by SSR and live API responses. */
export function workerResultLines(action: string, output: Record<string, unknown>): string[] {
  const root = output as Record<string, any>;
  const result = root?.outputs?.execute?.result ?? root?.result_details?.result ?? root?.result;
  if (!result || typeof result !== 'object') return ['尚无执行结果'];
  const lines: string[] = [];
  if (action === 'research') {
    if (typeof result.findings?.headline === 'string') lines.push(result.findings.headline);
    const counts = result.source_counts;
    if (counts) lines.push(`依据 ${Number(counts.posts ?? 0)} 篇笔记、${Number(counts.comments ?? 0)} 条评论；执行 ${Number(counts.provider_searches ?? 0)} 次搜索。`);
  } else if (action === 'discovery') {
    const batch = result.batch;
    if (batch) {
      const state = batch.status === 'exhausted' ? '本批搜索已完成' : batch.status === 'partial' ? '本批搜索部分完成'
        : batch.status === 'cancelled' ? '本批搜索已取消' : '本批搜索受阻';
      const coverage = batch.selected_queries > 0 ? `，完成 ${batch.completed_queries}/${batch.selected_queries} 个搜索词` : '';
      const leads = Array.isArray(result.leads_touched) ? result.leads_touched.length : 0;
      lines.push(`${state}${coverage}，命中 ${leads} 条客户线索。`);
    }
    if (result.blocked?.reason) lines.push(workerDisplayError(String(result.blocked.reason))!);
    if (!batch && Array.isArray(result.runs)) lines.push(`执行 ${result.runs.length} 次搜索，更新 ${Array.isArray(result.leads_touched) ? result.leads_touched.length : 0} 条客户线索。`);
    for (const run of result.runs ?? []) {
      const reason = run.error ? workerDisplayError(String(run.error)) : null;
      if (reason && !lines.includes(reason)) lines.push(reason);
    }
  } else if (action === 'voice') {
    if (result.reason) lines.push(workerDisplayError(String(result.reason))!);
    if (result.status === 'AVAILABLE' && result.profile) lines.push(`已学习账号风格，依据 ${Number(result.profile.sample_count ?? result.used ?? 0)} 篇笔记。`);
    else if (!result.reason) lines.push('本次未生成新的账号风格。');
  } else if (action === 'draft') {
    if (typeof result.title === 'string' && result.title) lines.push(result.title);
    const labels: Record<string, string> = { PLANNED: '待起草', DRAFTED: '已生成草稿', CHANGES_REQUIRED: '需要修改', IN_REVIEW: '等待审核' };
    if (result.status) lines.push(labels[result.status] ?? '内容已更新，请查看草稿。');
  } else if (action === 'qualification') {
    if (typeof result.sales_qualified === 'boolean') lines.push(result.sales_qualified ? '已达到销售合格条件。' : '尚未达到销售合格条件。');
    if (Array.isArray(result.reasons) && result.reasons.length) lines.push('已知：' + result.reasons.join('；'));
    if (Array.isArray(result.missing) && result.missing.length) lines.push('待了解：' + result.missing.join('；'));
  }
  return lines.length ? lines.map(line => scrubInternals(line)).filter(Boolean) : ['已记录任务结果，请查看执行明细。'];
}

/** Deferred retry is shown separately from the recorded failure reason. */
export function workerDisplayError(raw: string | null | undefined): string | null {
  const normalized = raw?.replace(/^(?:step\s+["'][^"']+["']\s+failed:\s*)?(?:(?:[A-Za-z]+Error|Error):\s*)*/i, '')
    .replace(/\bsimulation\b/gi, '演示模式')
    .replace(/\bmcp\b/gi, '小红书连接')
    .replace(/\bnone\b/gi, '未连接')
    .replace(/\bmanual\b/gi, '手动模式');
  return humanProblem(normalized)?.replace('稍后会自动重试', '请稍后点击「重新执行」') ?? null;
}

export function presentWorkerTask(task: WorkerTask) {
  const details = task.output.result_details as { reason?: string; result?: { reason?: string; blocked?: { reason?: string } } } | undefined;
  const reason = details?.reason || details?.result?.reason || details?.result?.blocked?.reason || task.error;
  return { ...task, recovery_pending: task.status === 'QUEUED' && Boolean(task.error), display_error: workerDisplayError(reason), result_lines: workerResultLines(task.action, task.output) };
}
