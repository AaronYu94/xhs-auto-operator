/**
 * Buyer screening of discovery candidates: the rules nominate, a decision model decides who is a buyer (one typed
 * question per candidate, a measured threshold, no text it could invent), and the goal's area — not a fixed default —
 * decides which buyers become leads.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DecisionAnswer, DecisionProvider, DecisionRequest, DecisionResult, DecisionStatus } from '../../../src/providers/decision/types.ts';
import { SimulationXhsProvider } from '../../../src/providers/xhs/simulation.ts';
import { WorkflowEngine } from '../../../src/operator/workflow-engine.ts';
import { discoverStep } from '../../../src/operator/workflows.ts';
import { parseGoal } from '../../../src/operator/goal-parser.ts';
import { LEAD_FRESH_DAYS, ingestPublicContent, runSearchQuery, targetAreaFor } from '../../../src/skills/acquisition/lead-discovery/index.ts';
import { rescreenLeads } from '../../../src/skills/acquisition/lead-discovery/rescreen.ts';
import { assignLead } from '../../../src/skills/acquisition/account-assignment/index.ts';
import { lostReasonText, transitionLead } from '../../../src/skills/operations/crm/index.ts';
import { getLeadInbox } from '../../../src/skills/operations/analytics/index.ts';
import {
  BUYER_THRESHOLD,
  SCREEN_CONCURRENCY,
  buildScreenRequest,
  excerpt,
  inTargetArea,
  threadContext,
  type ThreadComment,
  verdictFromAnswers,
  type ScreenItem,
} from '../../../src/skills/acquisition/lead-discovery/buyer-screen.ts';
import { newId } from '../../../src/core/ids.ts';
import { createTestContext, type TestContext } from '../../helpers/context.ts';
import { dealerIdByKey, loadDealerFixture } from '../../helpers/fixtures.ts';

type Judge = (text: string) => { p: number; role?: string };

/** The comment the request asks about, read back out of the transcript. */
function judgedText(state: unknown): string {
  const lines = String(state).split('\n');
  const at = lines.findIndex((l) => l.startsWith('「要判断的这条」'));
  if (at < 0) return '';
  return lines[at]!.includes('就是这篇笔记本身') ? lines[at]!.split('：').slice(1).join('：') : (lines[at + 1] ?? '');
}
const whoAnswer = (p: number, role = 'owner'): Record<string, DecisionAnswer> => ({
  who: { type: 'choice', choice: p >= 0.5 ? 'buyer' : role, probabilities: { buyer: p, owner: 0, dealer: 0, advice: 0, chatter: 0, unclear: 0, [role]: 1 - p } },
});

/** Answers every screen with the probability the test picks for the text it is shown. */
class FakeDecision implements DecisionProvider {
  readonly name = 'fake';
  calls: DecisionRequest[] = [];
  private readonly judge: Judge;
  private readonly fail: boolean;
  constructor(judge: Judge, fail = false) {
    this.judge = judge;
    this.fail = fail;
  }
  status(): DecisionStatus {
    return { provider: 'fake', status: 'AVAILABLE', model: 'fake-jev', reason: 'test' };
  }
  async evaluate(req: DecisionRequest): Promise<DecisionResult> {
    this.calls.push(req);
    if (this.fail) return { ok: false, reason: 'lead_screening: HTTP 503: upstream unavailable' };
    const { p, role } = this.judge(judgedText(req.state));
    return { ok: true, model: 'fake-jev', answers: whoAnswer(p, role), input_tokens: 500 };
  }
}

const item = (id: string, text: string, extra: Partial<ScreenItem> = {}): ScreenItem => ({
  id,
  source_type: 'comment',
  text,
  author_nickname: null,
  ip_location: null,
  reply_to: null,
  ...extra,
});
const answers = whoAnswer;

describe('buyer-screen: verdicts (pure)', () => {
  const ask = item('i0', '小鹏L03有转让的吗或者现车，最好10月能提的，坐标浙江');

  it('the threshold decides; below it the likeliest other identity names why', () => {
    const buyer = verdictFromAnswers(ask, answers(BUYER_THRESHOLD));
    assert.equal(buyer?.role, 'buyer');
    assert.equal(buyer?.reason, `购车意向 ${Math.round(BUYER_THRESHOLD * 100)}%`);
    const owner = verdictFromAnswers(ask, answers(BUYER_THRESHOLD - 0.01, 'owner'));
    assert.equal(owner?.role, 'owner');
    assert.equal(owner?.reason, `已购车/已下订（购车意向 ${Math.round((BUYER_THRESHOLD - 0.01) * 100)}%）`);
    const mixed = verdictFromAnswers(ask, { who: { type: 'choice', choice: 'chatter', probabilities: { buyer: 0.2, owner: 0.1, dealer: 0.15, advice: 0.05, chatter: 0.3, unclear: 0.2 } } });
    assert.equal(mixed?.role, 'chatter');
    const unclear = verdictFromAnswers(ask, { who: { type: 'choice', choice: 'unclear', probabilities: { buyer: 0.1, owner: 0.05, dealer: 0.05, advice: 0.05, chatter: 0.05, unclear: 0.7 } } });
    assert.equal(unclear?.role, 'chatter', '看不出 is no signal: never a buyer, filed as small talk');
    assert.equal(verdictFromAnswers(ask, { buyer: { type: 'boolean', probability: 0.9 } }), null, 'a missing answer is no verdict');
  });

  it('the quote is a verbatim excerpt and the place comes from the text itself, never inferred', () => {
    const v = verdictFromAnswers(ask, answers(0.9))!;
    assert.ok(ask.text.includes(v.quote));
    assert.equal(v.quote, '小鹏L03有转让的吗或者现车，最好10月能提的，坐标浙江'.slice(0, 40));
    assert.equal(v.location, '浙江');
    assert.equal(verdictFromAnswers(item('i1', '现车多少钱', { ip_location: '上海' }), answers(0.9))?.location, null, 'IP 属地 is not a stated place');
    assert.equal(excerpt('落地多少？想这周去看'), '落地多少');
  });

  it('one six-way question about a transcript; the question names the text the way the transcript does', () => {
    const req = buildScreenRequest({ title: '小鹏L03提车一个月', content: '说说感受' }, item('i0', '我也是', { reply_to: '我也定了525max' }), ['小鹏']);
    assert.equal(req.purpose, 'lead_screening');
    assert.equal(typeof req.state, 'string');
    const state = req.state as string;
    assert.match(state, /门店经营品牌：小鹏/);
    assert.match(state, /标题：小鹏L03提车一个月/);
    assert.match(state, /【被回复的评论】发言人不详\n我也定了525max/);
    assert.match(state, /「要判断的这条」回复上面那条\n我也是/);
    assert.deepEqual(Object.keys(req.questions), ['who']);
    const who = req.questions.who;
    assert.equal(who?.type, 'choice');
    assert.deepEqual(Object.keys((who as { criteria: object }).criteria), ['buyer', 'owner', 'dealer', 'advice', 'chatter', 'unclear']);
    // asking about a label the state does not have costs ten points of AUC: the two must agree
    assert.match(who!.instructions, /「要判断的这条」/);
    assert.ok(state.includes('「要判断的这条」'));
  });
});

describe('buyer-screen: the thread around a comment (pure)', () => {
  const c = (id: string, author: string | null, content: string, parent: string | null = null, at = `2026-09-0${id.length}`): ThreadComment => ({ id, parent_id: parent, author_id: author, content, at });
  const thread = [
    c('1', 'seller', '可惜你不在西北，价格真是太优惠了'),
    c('22', 'asker', '多少', '1'),
    c('333', 'asker', '我有置换的'),
    c('4444', 'op', '欢迎来看车', '22'),
    c('55555', 'asker', '那这个价格差不多不', '4444'),
    c('666666', 'asker', '再问一下贷款', '333'),
  ];

  it('says who the comment answers: another user, the note author, or the person themselves', () => {
    assert.equal(threadContext('op', thread, thread[1]!).reply_speaker, 'other_user');
    assert.equal(threadContext('op', thread, thread[4]!).reply_speaker, 'note_author');
    assert.equal(threadContext('op', thread, thread[5]!).reply_speaker, 'same_person');
    assert.equal(threadContext('op', thread, thread[0]!).reply_speaker, null, 'a comment on the note itself answers nobody');
  });

  it('knows the note author, and lists the same person\'s other comments oldest first without repeating the parent', () => {
    assert.equal(threadContext('op', thread, thread[3]!).is_note_author, true);
    assert.equal(threadContext('op', thread, thread[1]!).is_note_author, false);
    assert.equal(threadContext(null, thread, thread[3]!).is_note_author, false, 'no known note author: nobody is it');
    const ctx = threadContext('op', thread, thread[1]!);
    assert.deepEqual(ctx.other_by_author, ['我有置换的', '那这个价格差不多不', '再问一下贷款']);
    assert.deepEqual(threadContext('op', thread, c('9', null, '匿名')).other_by_author, [], 'an author without an id has no history');
    const many = [...Array.from({ length: 8 }, (_, i) => c(`x${i}`.padEnd(i + 2, 'x'), 'u', `第${i}条`)), c('now', 'u', '这条')];
    assert.equal(threadContext(null, many, many.at(-1)!).other_by_author?.length, 4, 'at most four');
  });

  it('writes only what is known, and a post is judged as the note author\'s own text', () => {
    const plain = buildScreenRequest({ title: 't', content: 'c' }, item('i0', '落地多少', { reply_to: '价格真是太优惠了' }), ['小鹏']);
    assert.doesNotMatch(plain.state as string, /其他评论|发言人：评论者|发言人：笔记作者/, 'nothing invented for an item without thread facts');
    const rich = buildScreenRequest(
      { title: 't', content: 'c' },
      item('i0', '落地多少', { reply_to: '价格真是太优惠了', reply_speaker: 'other_user', is_note_author: false, other_by_author: ['我有置换的', '再问一下贷款'] }),
      ['小鹏'],
    );
    const state = rich.state as string;
    assert.match(state, /【被回复的评论】发言人：另一位用户\n价格真是太优惠了/);
    assert.match(state, /「要判断的这条」回复上面那条，发言人：评论者\n落地多少/);
    assert.match(state, /【同一个人在这篇笔记下的其他评论】\n- 我有置换的\n- 再问一下贷款$/);
    assert.notEqual(rich.questions.who, plain.questions.who, 'each request gets its own copy of the question');
    const post = buildScreenRequest({ title: '准备买i3', content: '杭州有现车吗' }, item('i1', '准备买i3，杭州有现车吗', { source_type: 'post' }), ['宝马']);
    assert.match(post.state as string, /「要判断的这条」就是这篇笔记本身，发言人是笔记作者（楼主）：准备买i3，杭州有现车吗/);
  });
});

describe('buyer-screen: target area comes from the goal', () => {
  const zhoushan = { city: '舟山', province: '浙江' };
  it('stated place first, then IP province; unknown stays in; nationwide accepts all', () => {
    assert.equal(inTargetArea(zhoushan, '广东', '坐标杭州').inside, true, 'stated 杭州 is in 浙江');
    assert.equal(inTargetArea(zhoushan, '浙江', '人在厦门').inside, false, 'stated place beats IP');
    assert.equal(inTargetArea(zhoushan, '浙江', null).inside, true);
    assert.equal(inTargetArea(zhoushan, '福建', null).inside, false);
    assert.equal(inTargetArea(zhoushan, null, null).basis, 'unknown');
    assert.equal(inTargetArea(null, '福建', null).inside, true);
  });

  it('全国 in a goal means no area; no place means the store area; a named place wins', () => {
    const ctx = createTestContext();
    const hz = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const dealer = ctx.db.table('dealers').require(hz);
    const now = ctx.clock.now();
    assert.equal(parseGoal('搜索全国想要下单宝马的客户', dealer, now).nationwide, true);
    assert.notEqual(parseGoal('这个月在杭州获取宝马i3线索', dealer, now).nationwide, true);
    const goal = (text: string) => {
      const id = newId('goal');
      ctx.db.table('operator_goals').insert({ id, dealer_id: hz, text, spec: parseGoal(text, dealer, now), status: 'active', plan: [], created_at: ctx.clock.iso(), updated_at: ctx.clock.iso() });
      return id;
    };
    assert.equal(targetAreaFor(ctx, dealer, goal('搜索全国想要下单宝马的客户')), null);
    assert.deepEqual(targetAreaFor(ctx, dealer, goal('获取宝马线索')), { city: dealer.city, province: dealer.province });
    assert.deepEqual(targetAreaFor(ctx, dealer, goal('这个月在宁波获取宝马线索')), { city: '宁波', province: '浙江' });
    assert.deepEqual(targetAreaFor(ctx, dealer, null), { city: dealer.city, province: dealer.province });
  });
});

function setup(decision?: DecisionProvider): { ctx: TestContext; hz: string; queryId: string } {
  const ctx = createTestContext();
  const hz = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
  ctx.xhs = SimulationXhsProvider.fromFile(ctx.clock);
  if (decision) ctx.decision = decision;
  const now = ctx.clock.iso();
  const q = ctx.db.table('search_queries').insert({
    id: newId('q'), dealer_id: hz, goal_id: null, text: '宝马i3', query_class: 'direct_model', brand: 'BMW', model: null, location: null,
    priority: 0.9, status: 'active', parent_query_id: null, generation_reason: 'test', created_at: now, updated_at: now,
  });
  return { ctx, hz, queryId: q.id };
}

describe('lead-discovery with a decision model: only screened buyers become leads', () => {
  it('rules-only baseline has leads; the model rejecting everyone leaves none, with the reasons recorded', async () => {
    const base = setup();
    const baseline = await runSearchQuery(base.ctx, { dealer_id: base.hz, query_id: base.queryId });
    assert.ok(base.ctx.db.table('leads').count() > 0, 'the rules nominate candidates');

    const decision = new FakeDecision(() => ({ p: 0.05, role: 'owner' }));
    const { ctx, hz, queryId } = setup(decision);
    const run = await runSearchQuery(ctx, { dealer_id: hz, query_id: queryId });
    assert.equal(run.status, 'SUCCEEDED');
    assert.equal(ctx.db.table('leads').count(), 0);
    assert.ok(decision.calls.length > 0 && decision.calls.every((c) => c.purpose === 'lead_screening'));
    const d = ctx.db.table('agent_decisions').findMany({ decision_type: 'lead_prefilter' }).find((x) => (x.output.screen as { candidates: number }).candidates > 0);
    assert.ok(d);
    assert.equal((d.output.screen as { by: string }).by, 'model');
    assert.ok(((d.output.screen as { rejected: Record<string, number> }).rejected.owner ?? 0) > 0);
    assert.equal(run.comments_scanned, baseline.comments_scanned, 'same content read');
  });

  it('one call per candidate; a screened buyer becomes a lead with the verdict as verbatim evidence', async () => {
    const decision = new FakeDecision(() => ({ p: 0.91 }));
    const { ctx, hz, queryId } = setup(decision);
    await runSearchQuery(ctx, { dealer_id: hz, query_id: queryId });
    const leads = ctx.db.table('leads').findMany({});
    assert.ok(leads.length > 0);
    const signal = ctx.db.table('lead_signals').findMany({ lead_id: leads[0].id })[0];
    const ev = signal.evidence.find((e) => e.code === 'llm_screen');
    assert.ok(ev, 'screen evidence stored');
    assert.ok(signal.content.includes(ev.quote ?? '\u0000'), 'quote is verbatim');
    assert.match(ev.label, /AI 复核：购车意向 91%/);
    const d = ctx.db.table('agent_decisions').findMany({ decision_type: 'lead_prefilter' }).filter((x) => (x.output.screen as { candidates: number }).candidates > 0);
    const candidates = d.reduce((n, x) => n + (x.output.screen as { candidates: number }).candidates, 0);
    assert.equal(decision.calls.length, candidates, 'each candidate is its own question');
  });

  it('when the call fails nothing becomes a lead (never falls back to the rules while a model is configured)', async () => {
    const { ctx, hz, queryId } = setup(new FakeDecision(() => ({ p: 1 }), true));
    const run = await runSearchQuery(ctx, { dealer_id: hz, query_id: queryId });
    assert.equal(run.status, 'SUCCEEDED');
    assert.equal(ctx.db.table('leads').count(), 0);
    const d = ctx.db.table('agent_decisions').findMany({ decision_type: 'lead_prefilter' }).find((x) => (x.output.screen as { unscreened: number }).unscreened > 0);
    assert.ok(d);
    assert.match(String((d.output.screen as { failures: string[] }).failures[0]), /503/);
  });
});

it('resumes screening the stored note even when its search results no longer include it', { timeout: 3000 }, async () => {
  const decision = new FakeDecision(() => ({ p: 0.91 }));
  const { ctx, hz } = setup(decision);
  const ready = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const evaluate = decision.evaluate.bind(decision);
  decision.evaluate = async req => {
    const response = evaluate(req);
    if (decision.calls.length === SCREEN_CONCURRENCY) ready.resolve();
    await release.promise;
    return response;
  };

  const base = SimulationXhsProvider.fromFile(ctx.clock);
  const search = await base.searchNotes('宝马i3');
  assert.ok(search.ok);
  const note = await base.getNote(search.data[0]!);
  assert.ok(note.ok);
  const comments = Array.from({ length: SCREEN_CONCURRENCY + 2 }, (_, i) => ({
    platform_comment_id: `cancel-comment-${i}`, parent_comment_id: null, author: { platform_user_id: `cancel-buyer-${i}`, nickname: `买家${i}` },
    content: `准备买宝马i3，杭州有现车吗？我想问一下落地价 ${i}`, ip_location: '浙江',
    like_count: 0, published_at: ctx.clock.iso(), sub_comments: [],
  }));
  let searches = 0;
  base.searchNotes = async () => ({ ok: true, data: ++searches === 1 ? [search.data[0]!] : [] });
  base.getNote = async () => ({ ok: true, data: { ...note.data, title: '宝马i3购车讨论', content: '', author: { platform_user_id: null, nickname: null }, published_at: ctx.clock.iso() } });
  base.getComments = async () => ({ ok: true, data: comments });
  ctx.xhs = base;

  const engine = new WorkflowEngine([{ name: 'screen_resume', description: '', steps: [discoverStep()] }]);
  const pending = engine.start(ctx, 'screen_resume', { dealer_id: hz }, { dealer_id: hz, trigger: 'manual' });
  try {
    await ready.promise;
    const [run] = engine.listRuns(ctx);
    assert.equal(engine.cancel(ctx, run.id, { actor: 'operator', reason: 'stop' }).status, 'RUNNING');
  } finally {
    release.resolve();
  }
  const cancelled = await pending;
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(decision.calls.length, SCREEN_CONCURRENCY);
  const initial = ctx.db.table('lead_signals').findMany({});
  assert.equal(initial.length, SCREEN_CONCURRENCY);
  assert.equal((await engine.resume(ctx, cancelled.id)).status, 'SUCCEEDED');
  const final = ctx.db.table('lead_signals').findMany({});
  assert.equal(final.length, comments.length);
  for (const signal of initial) assert.deepEqual(final.find(row => row.id === signal.id), signal);
  assert.equal(ctx.db.all('SELECT 1 FROM discovery_pending_notes').length, 0);
});

describe('lead-discovery hands the thread to the decision model', () => {
  it('a reply is judged together with who it answers and what the same person said elsewhere under the note', async () => {
    const decision = new FakeDecision(() => ({ p: 0.9 }));
    const ctx = createTestContext();
    const hz = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    ctx.decision = decision;
    const comment = (id: string, user: string, content: string, parent: string | null = null) => ({
      platform_comment_id: id, parent_comment_id: parent, author: { platform_user_id: user, nickname: user }, content,
      ip_location: '浙江', like_count: 0, published_at: ctx.clock.iso(), sub_comments: [],
    });
    await ingestPublicContent(ctx, {
      dealer_id: hz,
      data_mode: 'import',
      notes: [{
        platform_post_id: 'thread-1', xsec_token: 't', title: '宝马i3值得买吗', content: '准备买i3，杭州有现车吗', tags: [], like_count: 0, comment_count: 0, collect_count: 0,
        author: { platform_user_id: 'op', nickname: '楼主' }, ip_location: '浙江', published_at: ctx.clock.iso(), url: null,
        comments: [
          comment('c1', 'seller', '杭州有现车，价格真的很优惠，可以私我'),
          comment('c2', 'asker', '宝马i3现货落地多少钱', 'c1'),
          comment('c3', 'asker', '我想这周去店里看看i3'),
        ],
      }],
    });
    const asked = decision.calls.map((r) => String(r.state));
    const reply = asked.find((t) => t.includes('宝马i3现货落地多少钱'));
    assert.ok(reply, 'the reply was a candidate');
    assert.match(reply, /【被回复的评论】发言人：另一位用户\n杭州有现车/);
    assert.match(reply, /「要判断的这条」回复上面那条，发言人：评论者/);
    assert.match(reply, /【同一个人在这篇笔记下的其他评论】\n- 我想这周去店里看看i3/);
    const plain = asked.find((t) => t.includes('\n我想这周去店里看看i3') && t.includes('「要判断的这条」直接评论笔记'));
    assert.ok(plain && !plain.includes('【被回复的评论】'), 'a comment on the note itself answers nobody');
    assert.match(plain, /【同一个人在这篇笔记下的其他评论】\n- 宝马i3现货落地多少钱/);
  });
});

describe('lead-discovery: only fresh content becomes leads', () => {
  it(`texts older than ${LEAD_FRESH_DAYS} days are stored but never evaluated`, async () => {
    const ctx = createTestContext();
    const hz = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const now = ctx.clock.now().getTime();
    const note = (id: string, daysAgo: number) => ({
      platform_post_id: id, xsec_token: 't', title: '宝马i3现在值得买吗', content: '想买i3，杭州现车多少钱？这周想去看看',
      author: { platform_user_id: `u-${id}`, nickname: '路人' }, like_count: 0, comment_count: 0, collect_count: 0, tags: [],
      ip_location: '浙江', published_at: new Date(now - daysAgo * 86_400_000).toISOString(), url: null, comments: [],
    });
    const freshSince = new Date(now - LEAD_FRESH_DAYS * 86_400_000).toISOString();
    const out = await ingestPublicContent(ctx, { dealer_id: hz, notes: [note('old', 10), note('new', 1)], data_mode: 'import', fresh_since: freshSince });
    assert.equal(out.posts, 2, 'both notes are stored');
    assert.equal(out.stale_skipped, 1);
    assert.equal(out.users_evaluated, 1);
    assert.equal(ctx.db.table('leads').count({ platform_user_id: 'u-old' }), 0);
    assert.equal(ctx.db.table('leads').count({ platform_user_id: 'u-new' }), 1);
  });
});

describe('rescreen: cleaning up leads the rules made before the screen', () => {
  async function seedRulesLeads() {
    const { ctx, hz, queryId } = setup();
    await runSearchQuery(ctx, { dealer_id: hz, query_id: queryId });
    const leads = ctx.db.table('leads').findMany({});
    assert.ok(leads.length >= 2, 'the rules made leads');
    return { ctx, hz, leads };
  }

  it('closes non-buyers with the verdict as the reason, keeps buyers, and never deletes anything', async () => {
    const { ctx, hz, leads } = await seedRulesLeads();
    const keep = leads[0].id;
    const rows = ctx.db.table('lead_signals').count();
    const keepTexts = new Set(ctx.db.table('lead_signals').findMany({ lead_id: keep }).map((s) => s.content));
    ctx.decision = new FakeDecision((text) => (keepTexts.has(text) ? { p: 0.9 } : { p: 0.05, role: 'owner' }));
    const out = await rescreenLeads(ctx, { dealer_id: hz, apply_area: false });
    assert.equal(out.checked, leads.length);
    assert.equal(out.kept, 1);
    assert.equal(out.closed, leads.length - 1);
    assert.equal(out.closed_by_role.owner, leads.length - 1);
    assert.equal(ctx.db.table('leads').require(keep).stage !== 'LOST', true);
    assert.equal(ctx.db.table('leads').count({ stage: 'LOST' }), leads.length - 1);
    assert.equal(ctx.db.table('lead_signals').count(), rows, 'signals are kept');
    const closed = leads.find((l) => l.id !== keep)!;
    const event = ctx.db.table('audit_events').findOne({ action: 'lead.rescreened', entity_id: closed.id });
    assert.match(String(event?.details.reason), /AI 复核（不是本地在市买家）：已购车\/已下订/);
  });

  it('a kept lead is marked as screened, so a second run does not pay for it again', async () => {
    const { ctx, hz, leads } = await seedRulesLeads();
    const decision = new FakeDecision(() => ({ p: 0.88 }));
    ctx.decision = decision;
    const first = await rescreenLeads(ctx, { dealer_id: hz, apply_area: false });
    assert.equal(first.kept, leads.length);
    assert.equal(first.closed, 0);
    const calls = decision.calls.length;
    const again = await rescreenLeads(ctx, { dealer_id: hz, apply_area: false });
    assert.equal(again.checked, 0, 'nothing left to screen');
    assert.equal(decision.calls.length, calls, 'no further calls');
    const signal = ctx.db.table('lead_signals').findMany({ lead_id: leads[0].id })[0];
    assert.match(String(signal.evidence.find((e) => e.code === 'llm_screen')?.label), /AI 复核：购车意向 88%/);
  });

  it('a failed screen leaves the lead untouched, and leads a human already contacted are never checked', async () => {
    const { ctx, hz, leads } = await seedRulesLeads();
    transitionLead(ctx, leads[0].id, 'QUALIFIED', { reason: 't', actor: 'test' });
    assignLead(ctx, leads[0].id, { actor: 'test' });
    transitionLead(ctx, leads[0].id, 'CONTACTED', { reason: 'sales wrote to them', actor: 'test' });
    ctx.decision = new FakeDecision(() => ({ p: 1 }), true);
    const out = await rescreenLeads(ctx, { dealer_id: hz });
    assert.equal(out.checked, leads.length - 1, 'the contacted lead is out of scope');
    assert.equal(out.closed, 0);
    assert.equal(out.unscreened, leads.length - 1);
    assert.match(out.failures[0] ?? '', /503/);
    assert.equal(ctx.db.table('leads').count({ stage: 'LOST' }), 0);
  });

  it('without a decision model nothing is touched', async () => {
    const { ctx, hz, leads } = await seedRulesLeads();
    const out = await rescreenLeads(ctx, { dealer_id: hz });
    assert.deepEqual([out.checked, out.closed, out.kept], [0, 0, 0]);
    assert.match(out.failures[0] ?? '', /AI 复核不可用/);
    assert.equal(ctx.db.table('leads').count({ stage: 'LOST' }), 0);
    assert.ok(leads.length > 0);
  });
});

describe('lead cards: where the lead came from, and why it was closed', () => {
  it('carries the search query and task of the signal, and a Chinese lost reason', async () => {
    const { ctx, hz, queryId } = setup();
    await runSearchQuery(ctx, { dealer_id: hz, query_id: queryId });
    const card = getLeadInbox(ctx, { dealer_id: hz, limit: 1 })[0];
    assert.equal(card.source.query_text, '宝马i3');
    assert.ok(card.source.search_run_id?.startsWith('run_'));
    assert.ok(card.source.searched_at);

    transitionLead(ctx, card.lead_id, 'LOST', { reason: 'llm_screen', actor: 'test' });
    const closed = getLeadInbox(ctx, { dealer_id: hz, limit: 50 }).find((c) => c.lead_id === card.lead_id);
    assert.equal(closed?.next_action, '已流失：AI 复核：不是本地在市买家');
    assert.equal(ctx.db.table('leads').require(card.lead_id).lost_reason, 'llm_screen', 'the code stays in the column');
    assert.equal(lostReasonText('客户说买了别的品牌'), '客户说买了别的品牌', 'text a human wrote is shown as it is');
  });
});
