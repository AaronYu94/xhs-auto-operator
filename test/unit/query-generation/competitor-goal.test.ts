import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createTestContext } from '../../helpers/context.ts';
import { loadDealerFixture, dealerIdByKey } from '../../helpers/fixtures.ts';
import { parseGoal } from '../../../src/operator/goal-parser.ts';
import { planQueries } from '../../../src/skills/acquisition/automotive-query-generation/index.ts';
import { competitorsOf } from '../../../src/domain/automotive-lexicon.ts';

it('a goal about competitor shoppers searches the competitor, never the store brand', () => {
  const ctx = createTestContext();
  try {
    const id = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const dealer = ctx.db.table('dealers').require(id);
    const spec = parseGoal('找一下在广西关注鸿蒙智行的客户,包括问界,享界,智界等', dealer, ctx.clock.now());
    const texts = planQueries(ctx, { dealer_id: id, goal: spec }).map((q) => q.text);
    for (const want of ['问界落地价', '广西问界', '问界M7值得买吗', '智界落地价', '享界S9落地价']) assert.ok(texts.includes(want), want);
    assert.ok(texts.every((t) => /问界|智界|享界|尊界/.test(t)), texts.filter((t) => !/问界|智界|享界|尊界/.test(t)).join('、'));
    assert.ok(!texts.some((t) => /宝马|M7$/.test(t) && !t.includes('问界')), 'no bare model names that collide with other makers');
  } finally { ctx.db.close(); }
});

it('a goal naming a store model and a competitor keeps both kinds of words', () => {
  const ctx = createTestContext();
  try {
    const id = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const dealer = ctx.db.table('dealers').require(id);
    const spec = parseGoal('杭州找在宝马X3和问界M7之间犹豫的客户', dealer, ctx.clock.now());
    assert.deepEqual(spec.competitors, [{ brand: 'AITO', models: ['AITO M7'] }]);
    const texts = planQueries(ctx, { dealer_id: id, goal: spec }).map((q) => q.text);
    assert.ok(texts.some((t) => t.includes('X3')) && texts.some((t) => t.includes('问界M7')));
  } finally { ctx.db.close(); }
});

it('鸿蒙智行 models are cross-shopped against the XPeng line-up they compete with', () => {
  assert.ok(competitorsOf('XPeng', 'G7').some((c) => c.model === 'AITO M7'));
  assert.ok(competitorsOf('AITO', 'AITO M7').some((c) => c.model === 'G7'));
  assert.ok(competitorsOf('Luxeed', 'Luxeed S7').some((c) => c.model === 'P7+'));
});
