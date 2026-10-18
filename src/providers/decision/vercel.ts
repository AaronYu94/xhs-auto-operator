import type { DecisionAnswer, DecisionProvider, DecisionQuestion, DecisionRequest, DecisionResult, DecisionStatus } from './types.ts';

/**
 * Decision models through Vercel AI Gateway (`POST {base}/evaluate`): `{model, state, questions}` in, one typed
 * answer per question out. Only the gateway's native evaluation endpoint works for these models; its
 * OpenAI-compatible chat endpoint rejects them ("decision model, not a language model").
 *
 * Every answer is checked against the question it answers (same key, same type, probabilities in 0..1, the choice
 * one of the offered options); a response that fails the check is a failed call, never a partial one.
 */
export const DECISION_DEFAULT_MODEL = 'typesafe-ai/jev';
export const AI_GATEWAY_DEFAULT_BASE_URL = 'https://ai-gateway.vercel.sh/v1';
export const DECISION_DEFAULT_TIMEOUT_MS = 30_000;
export const DECISION_DEFAULT_MAX_RETRIES = 2;
const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

export interface VercelDecisionProviderOptions {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  /** injectable for tests */
  sleep?: (ms: number) => Promise<void>;
}

type JsonObject = Record<string, unknown>;
const isObject = (x: unknown): x is JsonObject => typeof x === 'object' && x !== null && !Array.isArray(x);
const isProbability = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 1;

function upstreamMessage(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (isObject(parsed) && isObject(parsed.error) && typeof parsed.error.message === 'string') return parsed.error.message.slice(0, 300);
  } catch {
    // plain text
  }
  return raw.slice(0, 300);
}

/** Check one answer against the question it claims to answer (pure). */
export function validateDecisionAnswer(question: DecisionQuestion, raw: unknown): DecisionAnswer | null {
  if (!isObject(raw)) return null;
  if (question.type === 'boolean') {
    return raw.type === 'boolean' && isProbability(raw.probability) ? { type: 'boolean', probability: raw.probability } : null;
  }
  if (raw.type !== 'choice' || typeof raw.choice !== 'string' || !isObject(raw.probabilities)) return null;
  const options = Object.keys(question.criteria);
  if (!options.includes(raw.choice)) return null;
  const probabilities: Record<string, number> = {};
  for (const o of options) {
    const p = raw.probabilities[o];
    probabilities[o] = isProbability(p) ? p : 0;
  }
  return { type: 'choice', choice: raw.choice, probabilities };
}

export class VercelDecisionProvider implements DecisionProvider {
  readonly name = 'vercel-ai-gateway';
  readonly #apiKey: string;
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(opts: VercelDecisionProviderOptions) {
    if (!opts.apiKey?.trim()) throw new Error('VercelDecisionProvider: apiKey is required');
    this.#apiKey = opts.apiKey.trim();
    this.model = opts.model?.trim() || DECISION_DEFAULT_MODEL;
    this.baseUrl = (opts.baseUrl?.trim() || AI_GATEWAY_DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = opts.timeoutMs ?? DECISION_DEFAULT_TIMEOUT_MS;
    this.maxRetries = opts.maxRetries ?? DECISION_DEFAULT_MAX_RETRIES;
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  status(): DecisionStatus {
    return { provider: this.name, status: 'AVAILABLE', model: this.model, reason: `Vercel AI Gateway · ${this.model}` };
  }

  async evaluate(req: DecisionRequest): Promise<DecisionResult> {
    const body = JSON.stringify({ model: this.model, state: req.state, questions: req.questions });
    let last = 'no attempt';
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (attempt > 0) await this.sleep(500 * 2 ** (attempt - 1));
      let res: Response;
      try {
        res = await this.fetchImpl(`${this.baseUrl}/evaluate`, {
          method: 'POST',
          headers: { authorization: `Bearer ${this.#apiKey}`, 'content-type': 'application/json' },
          body,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        last = `${req.purpose}: ${err instanceof Error ? err.message : String(err)}`;
        continue;
      }
      const raw = await res.text();
      if (!res.ok) {
        last = `${req.purpose}: HTTP ${res.status}: ${upstreamMessage(raw)}`;
        if (RETRYABLE_STATUSES.has(res.status)) continue;
        return { ok: false, reason: last };
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return { ok: false, reason: `${req.purpose}: response is not JSON` };
      }
      if (!isObject(parsed) || !isObject(parsed.answers)) return { ok: false, reason: `${req.purpose}: response has no answers` };
      const answers: Record<string, DecisionAnswer> = {};
      for (const [key, question] of Object.entries(req.questions)) {
        const answer = validateDecisionAnswer(question, parsed.answers[key]);
        if (!answer) return { ok: false, reason: `${req.purpose}: answer "${key}" is missing or malformed` };
        answers[key] = answer;
      }
      const usage = isObject(parsed.usage) && typeof parsed.usage.inputTokens === 'number' ? parsed.usage.inputTokens : null;
      return { ok: true, model: typeof parsed.model === 'string' ? parsed.model : this.model, answers, input_tokens: usage };
    }
    return { ok: false, reason: last };
  }
}
