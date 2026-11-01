import assert from 'node:assert/strict';
import { it } from 'node:test';
import { isRecentCheck } from '../../../src/server/pages/connection-state.ts';
import { humanAction, humanSubject } from '../../../src/server/humanize.ts';
import { createTestContext } from '../../helpers/context.ts';

it('does not promote stale, missing, invalid or future probes to current readiness', () => {
  const now = Date.parse('2026-10-28T12:00:00Z');
  for (const stamp of [null, undefined, 'invalid', '2026-09-20T12:00:00Z', '2026-10-28T12:01:00Z']) assert.equal(isRecentCheck(stamp, now), false);
  assert.equal(isRecentCheck('2026-10-28T11:45:00Z', now), true);
  assert.equal(isRecentCheck('2026-10-28T11:44:59Z', now), false);
});
it('renders operational audit codes as store language without leaking unknown codes', () => {
  assert.equal(humanAction('workflow.completed'), '完成任务');
  assert.equal(humanAction('account.login_window_opened'), '打开登录窗口');
  assert.equal(humanAction('provider.unrecognized_action'), '更新记录');
  const ctx = createTestContext();
  assert.equal(humanSubject(ctx, 'console', 'local', null).label, '控制台');
  assert.equal(humanSubject(ctx, 'workflow_run', 'a', null).label, '运营任务');
  assert.equal(humanSubject(ctx, 'unknown_type', 'a', null).label, '系统记录');
});
