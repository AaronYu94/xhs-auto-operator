import assert from 'node:assert/strict';
import type { WorkerTask } from '../../../src/core/types.ts';
import { describe, it } from 'node:test';
import { workerResultLines, workerDisplayError, presentWorkerTask } from '../../../src/server/worker-results.ts';

const output = (result: unknown) => ({ outputs: { execute: { result } } });
describe('Worker recorded result summaries', () => {
  it('preserves real research no-data explanations and zero source counts', () => {
    const lines = workerResultLines('research', output({ findings: { headline: '账号未登录，未获取公开内容' }, source_counts: { posts: 0, comments: 0, provider_searches: 0 } }));
    assert.deepEqual(lines, ['账号未登录，未获取公开内容', '依据 0 篇笔记、0 条评论；执行 0 次搜索。']);
  });
  it('does not call unavailable voice output learned even with an old profile', () => {
    assert.deepEqual(workerResultLines('voice', output({ status: 'UNAVAILABLE', reason: '有效笔记不足', profile: { sample_count: 20 } })), ['有效笔记不足']);
  });
  it('summarizes discovery, draft and qualification without exposing internal IDs', () => {
    assert.deepEqual(workerResultLines('discovery', output({ runs: [{ id: 'internal-run' }], leads_touched: ['internal-lead'], blocked: null })), ['执行 1 次搜索，更新 1 条客户线索。']);
    assert.deepEqual(workerResultLines('draft', output({ title: '真实草稿标题', status: 'DRAFTED' })), ['真实草稿标题', '已生成草稿']);
    assert.deepEqual(workerResultLines('qualification', output({ sales_qualified: false, reasons: ['车型明确'], missing: ['预算未知'] })), ['尚未达到销售合格条件。', '已知：车型明确', '待了解：预算未知']);
  });
  it('reads failed skill result details and humanizes raw provider errors', () => {
    const lines = workerResultLines('discovery', { result_details: { result: { blocked: { reason: 'REQUIRES_AUTH get_feed_detail http://127.0.0.1:18060/mcp acc_abcdefghi' }, runs: [], leads_touched: [] } } });
    assert.match(lines[0], /扫码登录/);
    assert.doesNotMatch(lines.join(' '), /REQUIRES_AUTH|get_feed_detail|127\.0\.0\.1|acc_abcdefghi/);
    assert.match(workerDisplayError('timeout')!, /点击「重新执行」/);
    assert.doesNotMatch(workerDisplayError('timeout')!, /自动重试/);
  });
  it('distinguishes exhausted, partial and blocked batches from the recorded coverage', () => {
    const summarize = (status: string, completed_queries: number) => workerResultLines('discovery', output({
      batch: { status, selected_queries: 8, completed_queries }, runs: [], leads_touched: [],
    }))[0];
    assert.equal(summarize('exhausted', 8), '本批搜索已完成，完成 8/8 个搜索词，命中 0 条客户线索。');
    assert.equal(summarize('partial', 5), '本批搜索部分完成，完成 5/8 个搜索词，命中 0 条客户线索。');
    assert.equal(summarize('blocked', 0), '本批搜索受阻，完成 0/8 个搜索词，命中 0 条客户线索。');
  });
  it('normalizes the actual failed voice envelope and prefers its original reason', () => {
    const reason = '当前数据源（simulation）读不到账号自己的历史笔记';
    const raw = 'step "execute" failed: PolicyError: ' + reason;
    const task = { action: 'voice', error: raw, output: { result_details: { reason, result: { status: 'UNAVAILABLE', reason } } } } as unknown as WorkerTask;
    const presented = presentWorkerTask(task);
    assert.equal(presented.display_error, '当前数据源（演示模式）读不到账号自己的历史笔记');
    assert.deepEqual(presented.result_lines, [presented.display_error]);
    assert.equal(workerDisplayError(raw), presented.display_error);
    assert.doesNotMatch([presented.display_error, ...presented.result_lines].join(' '), /step|execute|PolicyError|simulation/);
    assert.equal(task.error, raw, 'diagnostic record is unchanged');
  });

});
