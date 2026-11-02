import assert from 'node:assert/strict';
import { it } from 'node:test';
import { newId } from '../../src/core/ids.ts';
import type { GoalSpec, IntentDetection } from '../../src/core/types.ts';
import { WorkflowEngine } from '../../src/operator/workflow-engine.ts';
import { computeGoalProgress, updateGoalProgressStep } from '../../src/operator/workflows.ts';
import { upsertLeadFromSignal } from '../../src/skills/acquisition/lead-deduplication/index.ts';
import { planContent } from '../../src/skills/content/content-planning/index.ts';
import { transitionLead } from '../../src/skills/operations/crm/index.ts';
import { createTestContext } from '../helpers/context.ts';
import { dealerIdByKey, loadDealerFixture } from '../helpers/fixtures.ts';

it('goal progress and completion use unique attributed customers, never unrelated store transitions', async () => {
  const ctx = createTestContext();
  try {
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const goal = (text: string) => ctx.db.table('operator_goals').insert({ id: newId('goal'), dealer_id: dealerId, text, spec: { type: 'lead_generation', models: [], target_leads: 1 }, status: 'active', plan: [], created_at: ctx.clock.iso(), updated_at: ctx.clock.iso() });
    const own = goal('本店宝马客户'), competitor = goal('广西问界客户'), old = goal('旧目标缺少归属');
    const engine = new WorkflowEngine([{ name: 'goal_progress', description: 'exact goal progress', steps: [
      { key: 'discover', agent: 'lead-hunting-agent', skill: 'automotive-query-generation', description: 'fake search', run: () => ({ runs: [{ status: 'SUCCEEDED' }] }) }, updateGoalProgressStep(),
    ] }, { name: 'unknown_progress', description: 'history without evidence', steps: [updateGoalProgressStep()] }]);
    const historical = ctx.db.table('workflow_runs').insert({ id: newId('wf'), dealer_id: dealerId, goal_id: own.id, workflow: 'goal_progress', trigger: 'manual', status: 'SUCCEEDED', input: {}, output: {}, error: null, resumed_from_run_id: null, started_at: ctx.clock.iso(), finished_at: ctx.clock.iso() });
    ctx.runId = historical.id;
    const detection: IntentDetection = { is_purchase_signal: true, intent: { brand: 'BMW', model: 'i3', purchase_stage: 'active_shopping' }, evidence: [], transaction_questions: [], strength: 1, negative: false, engine: 'rules' };
    const input = { dealer_id: dealerId, identity: { platform_user_id: 'goal-buyer', username: '买车客户' }, signal: { source_type: 'import' as const, content: '想买i3', signal_at: ctx.clock.iso(), detection } };
    const hit = upsertLeadFromSignal(ctx, input);
    upsertLeadFromSignal(ctx, input);
    upsertLeadFromSignal(ctx, { ...input, signal: { ...input.signal, content: 'i3价格多少' } });
    transitionLead(ctx, hit.lead.id, 'QUALIFIED', { reason: 'qualified', actor: 'test' });
    transitionLead(ctx, hit.lead.id, 'APPOINTMENT', { reason: 'appointment', actor: 'test' });
    ctx.runId = null;
    const scoped = computeGoalProgress(ctx, own);
    assert.equal(scoped.qualified_leads, 1);
    assert.equal(scoped.appointments, 1);
    assert.equal(scoped.lead_progress_known, true);
    assert.equal(computeGoalProgress(ctx, competitor).qualified_leads, 0);
    assert.equal(computeGoalProgress(ctx, old).lead_progress_known, false);
    await engine.start(ctx, 'goal_progress', {}, { dealer_id: dealerId, goal_id: own.id, trigger: 'goal' });
    await engine.start(ctx, 'goal_progress', {}, { dealer_id: dealerId, goal_id: competitor.id, trigger: 'goal' });
    await engine.start(ctx, 'unknown_progress', {}, { dealer_id: dealerId, goal_id: old.id, trigger: 'goal' });
    assert.equal(ctx.db.table('operator_goals').require(own.id).status, 'completed');
    assert.equal(ctx.db.table('operator_goals').require(competitor.id).status, 'active');
    assert.equal(computeGoalProgress(ctx, competitor).lead_progress_known, true);
    assert.equal(computeGoalProgress(ctx, competitor).qualified_leads, 0);
    assert.equal(ctx.db.table('operator_goals').require(old.id).status, 'active');
  } finally { ctx.db.close(); }
});

it('unrelated published content cannot complete another content goal; missing historical links stay unknown', async () => {
  const ctx = createTestContext();
  try {
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const goal = (text: string) => ctx.db.table('operator_goals').insert({ id: newId('goal'), dealer_id: dealerId, text, spec: { type: 'content_campaign', models: [], notes: ['每个账号发布 1 篇'] } as GoalSpec, status: 'active', plan: [], created_at: ctx.clock.iso(), updated_at: ctx.clock.iso() });
    const own = goal('本店内容'), other = goal('另一个内容目标');
    const planned = planContent(ctx, { dealer_id: dealerId, goal_id: own.id, period_start: '2026-09-12', days: 1 });
    assert.ok(planned.posts.length);
    for (const post of planned.posts) ctx.db.table('posts').update(post.id, { status: 'PUBLISHED' });
    assert.equal(computeGoalProgress(ctx, own).posts_published, planned.posts.length);
    assert.equal(computeGoalProgress(ctx, other).posts_published, 0);
    assert.equal(computeGoalProgress(ctx, other).content_progress_known, false);
    const engine = new WorkflowEngine([{ name: 'progress', description: 'content attribution', steps: [updateGoalProgressStep()] }]);
    await engine.start(ctx, 'progress', {}, { dealer_id: dealerId, goal_id: own.id, trigger: 'goal' });
    assert.equal(ctx.db.table('operator_goals').require(own.id).status, 'completed');
    await engine.start(ctx, 'progress', {}, { dealer_id: dealerId, goal_id: other.id, trigger: 'goal' });
    assert.equal(ctx.db.table('operator_goals').require(other.id).status, 'active');
  } finally { ctx.db.close(); }
});
