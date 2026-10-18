import { DisabledDecisionProvider, type DecisionProvider } from './types.ts';
import { VercelDecisionProvider } from './vercel.ts';

export * from './types.ts';
export { AI_GATEWAY_DEFAULT_BASE_URL, DECISION_DEFAULT_MODEL, VercelDecisionProvider, validateDecisionAnswer } from './vercel.ts';

export const DECISION_PROVIDERS = ['vercel', 'none'] as const;

/**
 * Pick the decision-model provider from the environment:
 * - `DECISION_PROVIDER=none` disables it; `vercel` (or unset with `AI_GATEWAY_API_KEY` set) uses Vercel AI Gateway.
 * - key `AI_GATEWAY_API_KEY`, model `DECISION_MODEL` (default `typesafe-ai/jev`), base URL `AI_GATEWAY_BASE_URL`.
 * Without a key it is unavailable, and the call sites fall back to what they did before there was one (rules).
 */
export function createDecisionProvider(env: Record<string, string | undefined>): DecisionProvider {
  const kind = env.DECISION_PROVIDER?.trim().toLowerCase() || '';
  const key = env.AI_GATEWAY_API_KEY?.trim();
  if (kind === 'none') return new DisabledDecisionProvider('Decision model disabled (DECISION_PROVIDER=none): rules decide');
  if (!key) {
    return new DisabledDecisionProvider(
      kind === 'vercel' ? 'DECISION_PROVIDER=vercel but AI_GATEWAY_API_KEY is not set: rules decide' : undefined,
    );
  }
  return new VercelDecisionProvider({ apiKey: key, model: env.DECISION_MODEL, baseUrl: env.AI_GATEWAY_BASE_URL });
}
