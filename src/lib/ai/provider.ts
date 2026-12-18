import type { PlanPrompt } from "./prompt";
import type { PlanDraftRequest } from "./request";

/**
 * A plan drafter: something that answers a prompt with the JSON text of a
 * plan. Swappable (see `getPlanDraftProvider`); no provider's own types leave
 * its module.
 */
export interface PlanDraftProvider {
  /** Shown on the consent screen: who receives the training data. */
  readonly label: string;
  /** True when it sends data outside the app. */
  readonly external: boolean;
  /**
   * The reply's raw text. `request` is the same data the prompt describes,
   * for providers that don't read prose (the fake). Throws a
   * `PlanDraftProviderError` when the provider can't answer.
   */
  generate(input: {
    request: PlanDraftRequest;
    prompt: PlanPrompt;
    signal?: AbortSignal;
  }): Promise<string>;
}

export type ProviderFailure =
  /** The provider's quota (the free tier's) is used up for now. */
  | "rate_limited"
  /** The provider failed, timed out or refused. */
  | "unavailable";

export class PlanDraftProviderError extends Error {
  constructor(
    readonly failure: ProviderFailure,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "PlanDraftProviderError";
  }
}
