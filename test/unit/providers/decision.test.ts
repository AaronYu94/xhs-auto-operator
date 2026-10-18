/**
 * Decision models through Vercel AI Gateway: the request shape the gateway expects, answers checked against the
 * questions they answer, retries only where a retry can help, and configuration from the environment.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createDecisionProvider, VercelDecisionProvider, validateDecisionAnswer, type DecisionRequest } from '../../../src/providers/decision/index.ts';

const REQ: DecisionRequest = {
  purpose: 'lead_screening',
  state: { 原文: '标配全款落地多少' },
  questions: {
    buyer: { type: 'boolean', instructions: '是否在买车？' },
    role: { type: 'choice', instructions: '身份？', criteria: { owner: '车主', chatter: '闲聊' } },
  },
};
const GOOD = {
  model: 'typesafe-ai/jev',
  answers: { buyer: { type: 'boolean', probability: 0.88 }, role: { type: 'choice', choice: 'chatter', probabilities: { owner: 0.1, chatter: 0.9 } } },
  usage: { inputTokens: 412, outputTokens: 20 },
};

function fakeFetch(responses: { status: number; body: unknown }[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const r = responses[Math.min(calls.length - 1, responses.length - 1)]!;
    return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), { status: r.status });
  }) as typeof fetch;
  return { impl, calls };
}
const provider = (impl: typeof fetch) => new VercelDecisionProvider({ apiKey: 'k-test', fetchImpl: impl, sleep: async () => {} });

describe('decision provider (Vercel AI Gateway)', () => {
  it('posts model, state and questions to /evaluate with the key, and returns checked answers', async () => {
    const f = fakeFetch([{ status: 200, body: GOOD }]);
    const res = await provider(f.impl).evaluate(REQ);
    assert.equal(f.calls[0]!.url, 'https://ai-gateway.vercel.sh/v1/evaluate');
    assert.equal((f.calls[0]!.init.headers as Record<string, string>).authorization, 'Bearer k-test');
    const body = JSON.parse(String(f.calls[0]!.init.body));
    assert.deepEqual(Object.keys(body), ['model', 'state', 'questions']);
    assert.equal(body.model, 'typesafe-ai/jev');
    assert.ok(res.ok);
    assert.equal(res.ok && res.answers.buyer!.type === 'boolean' && res.answers.buyer!.probability, 0.88);
    assert.equal(res.ok && res.input_tokens, 412);
  });

  it('a missing or malformed answer fails the whole call (never a partial decision)', async () => {
    const noRole = { ...GOOD, answers: { buyer: GOOD.answers.buyer } };
    assert.match((await provider(fakeFetch([{ status: 200, body: noRole }]).impl).evaluate(REQ) as { reason: string }).reason, /"role" is missing/);
    const offMenu = { ...GOOD, answers: { ...GOOD.answers, role: { type: 'choice', choice: 'buyer', probabilities: {} } } };
    assert.equal((await provider(fakeFetch([{ status: 200, body: offMenu }]).impl).evaluate(REQ)).ok, false);
    assert.equal((await provider(fakeFetch([{ status: 200, body: 'not json' }]).impl).evaluate(REQ)).ok, false);
    assert.equal(validateDecisionAnswer({ type: 'boolean', instructions: 'x' }, { type: 'boolean', probability: 1.2 }), null, 'probability outside 0..1');
  });

  it('retries a busy upstream, never a rejected request', async () => {
    const busy = fakeFetch([{ status: 503, body: { error: { message: 'busy' } } }, { status: 200, body: GOOD }]);
    assert.ok((await provider(busy.impl).evaluate(REQ)).ok);
    assert.equal(busy.calls.length, 2);
    const rejected = fakeFetch([{ status: 403, body: { error: { message: 'Free tier users do not have access to this model.' } } }]);
    const res = await provider(rejected.impl).evaluate(REQ);
    assert.equal(rejected.calls.length, 1);
    assert.match((res as { reason: string }).reason, /HTTP 403: Free tier/);
  });

  it('configured from the environment; without a key it is unavailable', () => {
    assert.equal(createDecisionProvider({}).status().status, 'UNAVAILABLE');
    assert.equal(createDecisionProvider({ AI_GATEWAY_API_KEY: 'k', DECISION_PROVIDER: 'none' }).status().status, 'UNAVAILABLE');
    assert.match(createDecisionProvider({ DECISION_PROVIDER: 'vercel' }).status().reason, /AI_GATEWAY_API_KEY is not set/);
    const on = createDecisionProvider({ AI_GATEWAY_API_KEY: 'k', DECISION_MODEL: 'typesafe-ai/jev-2' }).status();
    assert.deepEqual([on.status, on.model], ['AVAILABLE', 'typesafe-ai/jev-2']);
  });
});
