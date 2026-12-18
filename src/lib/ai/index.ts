/**
 * AI plan drafting: from a training profile to a validated multi-week plan.
 * Provider-agnostic: `draftPlan` talks to a `PlanDraftProvider`, picked by
 * `getPlanDraftProvider` from the environment. Without `GEMINI_API_KEY` a
 * deterministic fake answers (dev, CI, e2e), so nothing calls a real API.
 * Settings are read on every call so tests can change them.
 *
 * Privacy: providers only ever see a `PlanDraftRequest` (training data) and
 * the prompt built from it; see `request.ts`.
 */
import type { TrainingProfile } from "@/lib/training-profile/schema";
import { fakeProvider } from "./fake";
import { DEFAULT_GEMINI_MODEL, geminiProvider } from "./gemini";
import { buildPrompt, retryPrompt } from "./prompt";
import { PlanDraftProviderError, type PlanDraftProvider, type ProviderFailure } from "./provider";
import { planDraftRequest, type GoalRace } from "./request";
import { validateDraft, type DraftedPlan } from "./validate";

export { AI_PLAN_DEFAULT_WEEKS, AI_PLAN_MAX_WEEKS, defaultDraftWeeks } from "./request";
export type { GoalRace, PlanDraftRequest } from "./request";
export type { DraftedPlan, DraftedPlanDay } from "./validate";
export type { PlanDraftProvider, ProviderFailure } from "./provider";
export { PlanDraftProviderError } from "./provider";
export { fakeProvider } from "./fake";

export const AI_PROVIDERS = ["gemini", "fake"] as const;

function env(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

/**
 * The drafter for this environment, or null when drafting is off:
 *
 * - `AI_PROVIDER=fake`: the fake, whatever else is set.
 * - `GEMINI_API_KEY` set: Gemini, with `GEMINI_MODEL` (default `DEFAULT_GEMINI_MODEL`).
 * - Otherwise the fake, except in production, where a fake plan would be
 *   passed off as an AI one: there drafting stays off until the key is set.
 */
export function getPlanDraftProvider(): PlanDraftProvider | null {
  const choice = env("AI_PROVIDER");
  if (choice !== undefined && !(AI_PROVIDERS as readonly string[]).includes(choice)) {
    throw new Error(`AI_PROVIDER must be one of ${AI_PROVIDERS.join(", ")}, got "${choice}".`);
  }
  if (choice === "fake") return fakeProvider;
  const apiKey = env("GEMINI_API_KEY");
  if (apiKey) return geminiProvider(apiKey, env("GEMINI_MODEL") ?? DEFAULT_GEMINI_MODEL);
  if (choice === "gemini") throw new Error("GEMINI_API_KEY must be set when AI_PROVIDER=gemini.");
  return env("NEXT_PUBLIC_APP_ENV") === "production" ? null : fakeProvider;
}

export type DraftStage = "drafting" | "retrying";

export type DraftPlanOptions = {
  weeks: number;
  /** The user's date, "YYYY-MM-DD": a race before it is ignored. */
  today: string;
  provider: PlanDraftProvider;
  signal?: AbortSignal;
  onStage?: (stage: DraftStage) => void;
};

export type DraftPlanResult =
  | { ok: true; plan: DraftedPlan }
  | {
      ok: false;
      /** `invalid`: two replies in a row broke the rules. */
      failure: ProviderFailure | "invalid";
      errors: string[];
    };

/**
 * Draft a plan of `options.weeks` weeks for `profile`, ending on `race` (the
 * event a race goal links to) when there is one. The reply must pass
 * `validateDraft`; when it doesn't, the provider is asked once more with the
 * problems listed, and a second bad reply is an `invalid` failure.
 */
export async function draftPlan(
  profile: TrainingProfile,
  race: GoalRace | null,
  options: DraftPlanOptions,
): Promise<DraftPlanResult> {
  const { provider, signal, onStage } = options;
  const request = planDraftRequest(profile, race, options);
  let prompt = buildPrompt(request);
  let errors: string[] = [];
  for (const stage of ["drafting", "retrying"] as const) {
    onStage?.(stage);
    let reply: string;
    try {
      reply = await provider.generate({ request, prompt, signal });
    } catch (error) {
      if (error instanceof PlanDraftProviderError) {
        return { ok: false, failure: error.failure, errors: [error.message] };
      }
      throw error;
    }
    const validated = validateDraft(reply, request);
    if (validated.ok) return validated;
    errors = validated.errors;
    prompt = retryPrompt(prompt, reply, errors);
  }
  return { ok: false, failure: "invalid", errors };
}
