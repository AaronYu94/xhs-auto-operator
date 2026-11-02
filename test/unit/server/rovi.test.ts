import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext } from '../../helpers/context.ts';
import { loadDealerFixture, seedLead, seedAssignment, seedOutreach } from '../../helpers/fixtures.ts';
import { roviSummary, ROVI_JS, ROVI_SCRIPT } from '../../../src/server/rovi.ts';
import { layout } from '../../../src/server/render.ts';
import { workQueueCount } from '../../../src/server/work-queue.ts';

it('Rovi counts the same queue and sends waiting messages to 对话 · 待你审核', () => {
  const ctx = createTestContext();
  try {
    loadDealerFixture(ctx);
    const account = ctx.db.table('xhs_accounts').findMany()[0]!;
    assert.deepEqual(roviSummary(ctx, account.dealer_id), { pending_total: 0, queue: [] });
    const lead = seedLead(ctx, { dealer_id: account.dealer_id, platform_user_id: 'rovi-one' });
    const assignment = seedAssignment(ctx, { lead_id: lead.id, account_id: account.id });
    seedOutreach(ctx, { lead_id: lead.id, account_id: account.id, assignment_id: assignment.id, status: 'READY_FOR_REVIEW' });
    const one = roviSummary(ctx, account.dealer_id);
    assert.equal(one.pending_total, workQueueCount(ctx, account.dealer_id));
    assert.equal(one.queue.length, 1);
    assert.match(one.queue[0]!.href, /^\/conversations\?filter=review&dealer=/);
    const second = seedLead(ctx, { dealer_id: account.dealer_id, platform_user_id: 'rovi-two' });
    const secondAssignment = seedAssignment(ctx, { lead_id: second.id, account_id: account.id });
    seedOutreach(ctx, { lead_id: second.id, account_id: account.id, assignment_id: secondAssignment.id, status: 'READY_FOR_REVIEW' });
    assert.match(roviSummary(ctx, account.dealer_id).queue[0]!.href, /^\/conversations\?filter=review&dealer=/);
  } finally { ctx.db.close(); }
});

it('Rovi ships as one parseable script on every console page and only calls existing endpoints', () => {
  assert.doesNotThrow(() => new Function(ROVI_JS));
  const html = layout({ title: '测试', h1: '测试', subtitle: '', body: '', active: 'leads', dealers: [], dealerId: null, banners: [], operator: 'op', authEnabled: true, provider: { name: 'mcp', mode: 'live' }, exceptions: 0 } as never);
  assert.ok(html.includes(ROVI_SCRIPT));
  for (const path of ['/api/workflows/lead_discovery/run', '/api/workflows/account_planning/run', '/api/workflows/content_publishing/run', '/api/reports/', '/api/workflow-runs/', '/rovi'])
    assert.ok(ROVI_JS.includes(path), path);
  // Rovi inserts messages as text, never as markup.
  assert.doesNotMatch(ROVI_JS, /innerHTML\s*=\s*(?:m|entry|t|text|data)\b/);
});


it('Rovi opens the existing operations preview with the dealer and draft, without creating a goal', async () => {
  const start = ROVI_JS.indexOf('async function submitGoal(text)');
  const end = ROVI_JS.indexOf('// ── panel sections', start);
  const location = { href: '' };
  const submitGoal = new Function('location', 'withDealer', ROVI_JS.slice(start, end) + '; return submitGoal;')(location, (path: string) => path + '?dealer=selected-store');
  await submitGoal('广西问界M7客户');
  const target = new URL(location.href, 'https://console.test');
  assert.equal(target.pathname, '/operations');
  assert.equal(target.searchParams.get('dealer'), 'selected-store');
  assert.equal(target.searchParams.get('draft'), '广西问界M7客户');
  assert.equal(target.hash, '#new-plan');
  assert.doesNotMatch(ROVI_JS.slice(start, end), /api\(/);
});
