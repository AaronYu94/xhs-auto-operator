import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext } from '../../helpers/context.ts';
import { loadDealerFixture, dealerIdByKey, seedLead, seedAssignment, seedOutreach } from '../../helpers/fixtures.ts';
import { workspaceFunnel, responseSpeed, RATIO_MIN } from '../../../src/server/workspace-insights.ts';

const transition = (ctx: ReturnType<typeof createTestContext>, lead_id: string, to_stage: string, at: string) =>
  ctx.db.run('INSERT INTO lead_stage_transitions(id,lead_id,from_stage,to_stage,reason,actor,at) VALUES (?,?,?,?,?,?,?)', `tr_${lead_id}_${to_stage}`, lead_id, null, to_stage, '', 'test', at);

it('counts each lead at the furthest stage it ever reached, lost leads included', () => {
  const ctx = createTestContext();
  try {
    const dealer = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const now = ctx.clock.iso();
    const lost = seedLead(ctx, { dealer_id: dealer, platform_user_id: 'was-contacted', stage: 'LOST' });
    transition(ctx, lost.id, 'QUALIFIED', now);
    transition(ctx, lost.id, 'CONTACTED', now);
    seedLead(ctx, { dealer_id: dealer, platform_user_id: 'just-found', stage: 'DISCOVERED' });
    seedLead(ctx, { dealer_id: dealer, platform_user_id: 'qualified', stage: 'QUALIFIED' });
    seedLead(ctx, { dealer_id: dealer, platform_user_id: 'too-old', stage: 'WON', at: new Date(Date.parse(now) - 40 * 86400000).toISOString() });
    const f = workspaceFunnel(ctx, dealer);
    const count = (k: string) => f.steps.find((s) => s.key === k)!.count;
    assert.equal(count('found'), 3, 'only leads found in the last 30 days');
    assert.equal(count('qualified'), 2);
    assert.equal(count('contacted'), 1, 'contacted and then lost still counts as contacted');
    assert.equal(count('won'), 0);
    assert.ok(f.steps.every((s) => s.ratio === null), `no percentages below ${RATIO_MIN} people`);
    assert.equal(f.drop, null, 'no drop is read from fewer than 5 people');
  } finally { ctx.db.close(); }
});

it('gives ratios and the biggest drop once there are enough people', () => {
  const ctx = createTestContext();
  try {
    const dealer = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    for (let i = 0; i < 25; i++) seedLead(ctx, { dealer_id: dealer, platform_user_id: `q${i}`, stage: i < 20 ? 'QUALIFIED' : 'CONTACTED' });
    const f = workspaceFunnel(ctx, dealer);
    assert.equal(f.steps.find((s) => s.key === 'qualified')!.ratio, 1);
    assert.equal(f.steps.find((s) => s.key === 'contacted')!.ratio, 0.2);
    assert.deepEqual(f.drop, { from: '合格', to: '已联系', before: 25, after: 5 }, 'the most people lost, not the steepest ratio');
  } finally { ctx.db.close(); }
});

it('measures time to the first sent message and lists who has waited over a day', () => {
  const ctx = createTestContext();
  try {
    const dealer = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const account = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealer })[0]!;
    const nowMs = ctx.clock.now().getTime();
    const hoursAgo = (h: number) => new Date(nowMs - h * 3600000).toISOString();
    const sent = (name: string, foundHoursAgo: number, sentHoursAgo: number) => {
      const lead = seedLead(ctx, { dealer_id: dealer, platform_user_id: name, stage: 'CONTACTED', at: hoursAgo(foundHoursAgo) });
      const a = seedAssignment(ctx, { lead_id: lead.id, account_id: account.id });
      seedOutreach(ctx, { lead_id: lead.id, account_id: account.id, assignment_id: a.id, status: 'SENT_MANUALLY', sent_at: hoursAgo(sentHoursAgo) });
    };
    sent('fast', 10, 8); // 2h
    sent('slow', 30, 24); // 6h
    sent('slowest', 50, 40); // 10h
    const drafted = seedLead(ctx, { dealer_id: dealer, platform_user_id: 'drafted', stage: 'OUTREACH_READY', at: hoursAgo(30) });
    const a = seedAssignment(ctx, { lead_id: drafted.id, account_id: account.id });
    seedOutreach(ctx, { lead_id: drafted.id, account_id: account.id, assignment_id: a.id, status: 'READY_FOR_REVIEW' });
    seedLead(ctx, { dealer_id: dealer, platform_user_id: 'fresh', stage: 'QUALIFIED', at: hoursAgo(3) });
    seedLead(ctx, { dealer_id: dealer, platform_user_id: 'muted', stage: 'QUALIFIED', suppressed: true, at: hoursAgo(30) });
    const s = responseSpeed(ctx, dealer);
    assert.equal(s.measured, 3);
    assert.equal(s.median_ms, 6 * 3600000);
    assert.equal(s.waiting, 1, 'fresh leads and suppressed leads are not waiting');
    assert.equal(s.waiting_drafted, 1);
    assert.equal(s.examples[0]!.username, 'drafted');
    assert.match(s.examples[0]!.href, /^\/leads\/.+\?dealer=/);
  } finally { ctx.db.close(); }
});
