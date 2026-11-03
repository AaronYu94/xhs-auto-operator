import { AnthropicLlmProvider } from './anthropic.ts';
import { OpenRouterLlmProvider } from './openrouter.ts';
import { DisabledLlmProvider, type LlmProvider } from './types.ts';

export {
  AnthropicLlmProvider,
  ANTHROPIC_API_VERSION,
  ANTHROPIC_DEFAULT_BASE_URL,
  ANTHROPIC_DEFAULT_MAX_RETRIES,
  ANTHROPIC_DEFAULT_MAX_TOKENS,
  ANTHROPIC_DEFAULT_MODEL,
  ANTHROPIC_DEFAULT_TIMEOUT_MS,
  ANTHROPIC_MAX_RETRY_AFTER_MS,
  ANTHROPIC_REFUSAL_FALLBACK_BETA,
  ANTHROPIC_REFUSAL_FALLBACK_MODELS,
  structuredOutputSchemaIssue,
  toStructuredOutputSchema,
  validateJsonSchema,
} from './anthropic.ts';
export type { AnthropicEffort, AnthropicLlmProviderOptions } from './anthropic.ts';
export {
  OpenRouterLlmProvider,
  OPENROUTER_DEFAULT_BASE_URL,
  OPENROUTER_DEFAULT_MAX_RETRIES,
  OPENROUTER_DEFAULT_MAX_TOKENS,
  OPENROUTER_DEFAULT_MODEL,
  OPENROUTER_DEFAULT_TIMEOUT_MS,
  openRouterModelId,
} from './openrouter.ts';
export type { OpenRouterLlmProviderOptions } from './openrouter.ts';
export { DisabledLlmProvider } from './types.ts';
export type { LlmJsonRequest, LlmProvider, LlmResult, LlmStatus, LlmTextRequest } from './types.ts';

const DISABLED_FLAG = /^(0|false|off|no|disabled?)$/i;

export const LLM_PROVIDERS = ['anthropic', 'openrouter', 'vercel', 'none'] as const;
export type LlmProviderKind = (typeof LLM_PROVIDERS)[number];

type LlmEnv = Record<string, string | undefined>;

function createGatewayLlmProvider(env: LlmEnv, studio = false): LlmProvider {
  const apiKey = env.AI_GATEWAY_API_KEY?.trim();
  if (!apiKey) return new DisabledLlmProvider('LLM_PROVIDER=vercel but AI_GATEWAY_API_KEY is not set: deterministic engines active');
  return new OpenRouterLlmProvider({
    api: 'vercel',
    apiKey,
    model: (studio ? env.STUDIO_TEXT_MODEL?.trim() : undefined) || env.LLM_MODEL?.trim() || undefined,
    // A Studio generation job owns retry decisions, so don't retry an uncertain charge in the adapter.
    ...(studio ? { maxRetries: 0 } : {}),
  });
}

/**
 * Build the LLM provider from environment variables.
 * - `LLM_PROVIDER=anthropic|openrouter|vercel|none` picks explicitly; unset → first configured key in
 *   OpenRouter, Anthropic, Vercel AI Gateway order.
 * - OpenRouter: key `OPENROUTER_API_KEY`, model `LLM_MODEL` (OpenRouter id such as `anthropic/claude-sonnet-5`; a bare
 *   Anthropic id gets the `anthropic/` prefix), base URL `OPENROUTER_BASE_URL`.
 * - Anthropic: key `ANTHROPIC_API_KEY`, model `LLM_MODEL`, base URL `ANTHROPIC_BASE_URL`;
 *   `ANTHROPIC_REFUSAL_FALLBACKS=off|false|0|no` disables server-side refusal fallbacks (on by default for
 *   claude-opus-5 / claude-fable-5-1 / claude-mythos-5-1).
 * - Vercel: key `AI_GATEWAY_API_KEY`, model `LLM_MODEL` (default `openai/gpt-4.1-mini`), fixed Gateway URL.
 * - none / no key → DisabledLlmProvider (deterministic engines only; status UNAVAILABLE).
 */
export function createLlmProvider(env: LlmEnv): LlmProvider {
  const kind = env.LLM_PROVIDER?.trim().toLowerCase() || '';
  const openRouterKey = env.OPENROUTER_API_KEY?.trim();
  const anthropicKey = env.ANTHROPIC_API_KEY?.trim();
  if (kind === 'none') return new DisabledLlmProvider('LLM disabled (LLM_PROVIDER=none): deterministic engines active');
  if (kind === 'openrouter' || (!kind && openRouterKey)) {
    if (!openRouterKey) return new DisabledLlmProvider('LLM_PROVIDER=openrouter but OPENROUTER_API_KEY is not set: deterministic engines active');
    return new OpenRouterLlmProvider({ apiKey: openRouterKey, model: env.LLM_MODEL?.trim() || undefined, baseUrl: env.OPENROUTER_BASE_URL?.trim() || undefined });
  }
  if (kind === 'anthropic' || (!kind && anthropicKey)) {
    if (!anthropicKey) return new DisabledLlmProvider('LLM_PROVIDER=anthropic but ANTHROPIC_API_KEY is not set: deterministic engines active');
    const fallbacksFlag = env.ANTHROPIC_REFUSAL_FALLBACKS?.trim();
    return new AnthropicLlmProvider({
      apiKey: anthropicKey,
      model: env.LLM_MODEL?.trim() || undefined,
      baseUrl: env.ANTHROPIC_BASE_URL?.trim() || undefined,
      refusalFallbacks: fallbacksFlag ? !DISABLED_FLAG.test(fallbacksFlag) : undefined,
    });
  }
  if (kind === 'vercel' || (!kind && env.AI_GATEWAY_API_KEY?.trim())) return createGatewayLlmProvider(env);
  return new DisabledLlmProvider();
}

/** Keep the primary provider choice, with a Studio model override and explicit retries for Gateway jobs. */
export function createStudioLlmProvider(primary: LlmProvider, env: LlmEnv): LlmProvider {
  return primary.name === 'vercel' ? createGatewayLlmProvider(env, true) : primary;
}
