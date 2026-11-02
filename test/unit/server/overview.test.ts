import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { WorkflowEngine } from '../../../src/operator/workflow-engine.ts';
import type { RequestContext } from '../../../src/server/http.ts';
import { overviewPage } from '../../../src/server/pages/overview.ts';
import type { PageEnv } from '../../../src/server/pages/shell.ts';
import { transitionLead } from '../../../src/skills/operations/crm/index.ts';
import { createTestContext, type TestContext } from '../../helpers/context.ts';
import { dealerIdByKey, loadDealerFixture, seedLead } from '../../helpers/fixtures.ts';

function render(ctx: TestContext, dealerId: string): string {
  const env = { runtime: { ctx, config: { warnings: [] } }, options: { auth_enabled: true } } as unknown as PageEnv;
  const rc = { query: new URLSearchParams({ dealer: dealerId }), req: { headers: {} }, operator: 'op' } as unknown as RequestContext;
  return String(overviewPage(env, rc).html);
}

describe('今日: dealer / sales accounts found by lead research are not today’s buyers', () => {
  it('a qualified lead later closed as an industry account is left out of the buyer counts and the lead tile', () => {
    const ctx = createTestContext();
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const buyer = seedLead(ctx, { dealer_id: dealerId, platform_user_id: 'real-buyer', stage: 'CANDIDATE' });
    const seller = seedLead(ctx, { dealer_id: dealerId, platform_user_id: 'store-account', stage: 'CANDIDATE' });
    for (const lead of [buyer, seller]) transitionLead(ctx, lead.id, 'QUALIFIED', { reason: 'test', actor: 'test' });
    ctx.db.table('leads').update(seller.id, { actor_type: 'DEALER_OR_SALES' });
    transitionLead(ctx, seller.id, 'LOST', { reason: 'industry_account', actor: 'test' });

    const html = render(ctx, dealerId);
    assert.match(html, /经营目标/);
    assert.match(html, /goal-register/);
    assert.doesNotMatch(html, /运营统计与历史概览|当前待办请以工作台为准|now-main/);
    assert.ok(ctx.db.table('leads').get(buyer.id));
    assert.equal(ctx.db.table('leads').require(seller.id).stage, 'LOST');

  });

  it('without excluded accounts the counts are unchanged and no note is shown', () => {
    const ctx = createTestContext();
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const buyer = seedLead(ctx, { dealer_id: dealerId, platform_user_id: 'real-buyer', stage: 'CANDIDATE' });
    transitionLead(ctx, buyer.id, 'QUALIFIED', { reason: 'test', actor: 'test' });
    const html = render(ctx, dealerId);
    assert.doesNotMatch(html, /核实下来不是本地要买车的人/);
    assert.doesNotMatch(html, /已排除 <span class="st-num">/);
  });
});

it('keeps specified targets visible for unknown progress and distinguishes confirmed zero from unspecified targets', async () => {
  const ctx = createTestContext();
  try {
    const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const goal = ctx.db.table('operator_goals').insert({ id: 'goal_target_test', dealer_id: dealerId, text: '找到10位购车客户', spec: { type: 'lead_generation', models: [], target_leads: 10 }, status: 'active', plan: [], created_at: ctx.clock.iso(), updated_at: ctx.clock.iso() });
    const unknown = render(ctx, dealerId);
    assert.match(unknown, /线索产出归属待确认 \/ 目标 10 位合格线索/);
    assert.doesNotMatch(unknown, /0 \/ 10 位合格线索/);
    assert.match(unknown, /本目标运行实际命中的客户/);
    ctx.db.table('operator_goals').update(goal.id, { spec: { type: 'lead_generation', models: [] } });
    assert.match(render(ctx, dealerId), /线索产出归属待确认/);
    assert.doesNotMatch(render(ctx, dealerId), /目标 \d+ 位合格线索/);
    ctx.db.table('operator_goals').update(goal.id, { spec: goal.spec });
    const engine = new WorkflowEngine([{ name: 'zero_goal', description: 'confirmed empty search', steps: [{ key: 'discover', agent: 'lead-hunting-agent', skill: 'automotive-query-generation', description: 'empty search', run: () => ({ runs: [{ status: 'SUCCEEDED' }] }) }] }]);
    await engine.start(ctx, 'zero_goal', {}, { trigger: 'goal', dealer_id: dealerId, goal_id: goal.id });
    assert.match(render(ctx, dealerId), /0 \/ 10 位合格线索/);
    ctx.db.table('operator_goals').update(goal.id, { spec: { type: 'lead_generation', models: [] } });
    const unspecified = render(ctx, dealerId);
    assert.match(unspecified, /0 位合格线索/);
    assert.doesNotMatch(unspecified, /0 \/ \d+ 位合格线索|目标 \d+ 位合格线索/);
  } finally { ctx.db.close(); }
});
