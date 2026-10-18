import type { CapabilityStatus } from '../../core/types.ts';

/**
 * Optional decision-model layer: typed questions about a piece of state, answered with calibrated probabilities
 * instead of text (Vercel AI Gateway `/v1/evaluate`, e.g. TypeSafe AI's Jev). It never writes prose, so it cannot
 * invent a fact; what it can get wrong is the judgement, which is why every call site sets a threshold measured on
 * labelled data and treats a failed call as "not decided" — never as a rules fallback.
 */
export interface DecisionStatus {
  provider: string;
  status: CapabilityStatus;
  model: string | null;
  reason: string;
}

export type DecisionQuestion =
  | { type: 'boolean'; instructions: string; criteria?: { true: string; false: string } }
  | { type: 'choice'; instructions: string; criteria: Record<string, string> };

export type DecisionAnswer =
  | { type: 'boolean'; probability: number }
  | { type: 'choice'; choice: string; probabilities: Record<string, number> };

export interface DecisionRequest {
  /** short machine purpose for logging/audit, e.g. 'lead_screening' */
  purpose: string;
  /** what the questions are about: a string or a JSON-serialisable record */
  state: unknown;
  questions: Record<string, DecisionQuestion>;
}

export type DecisionResult =
  | { ok: true; model: string; answers: Record<string, DecisionAnswer>; input_tokens: number | null }
  | { ok: false; reason: string };

export interface DecisionProvider {
  readonly name: string;
  status(): DecisionStatus;
  evaluate(req: DecisionRequest): Promise<DecisionResult>;
}

export class DisabledDecisionProvider implements DecisionProvider {
  readonly name = 'none';
  private readonly reason: string;

  constructor(reason = 'No decision model configured (set AI_GATEWAY_API_KEY): rules decide') {
    this.reason = reason;
  }

  status(): DecisionStatus {
    return { provider: this.name, status: 'UNAVAILABLE', model: null, reason: this.reason };
  }
  async evaluate(): Promise<DecisionResult> {
    return { ok: false, reason: this.reason };
  }
}
