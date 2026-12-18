/**
 * The Google Gemini plan drafter, through the official Google Gen AI SDK.
 * Every Google type stays in this file.
 */
import { ApiError, GoogleGenAI, ThinkingLevel } from "@google/genai";
import { PlanDraftProviderError, type PlanDraftProvider, type ProviderFailure } from "./provider";
import { DRAFT_REPLY_JSON_SCHEMA } from "./response";

/** Stable, on the free tier, with structured output (December 2026). Override with `GEMINI_MODEL`. */
export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

/**
 * One attempt may take this long; the draft makes at most two, inside the
 * route's 240 s. The SDK also sends it to Google as the server deadline.
 */
const TIMEOUT_MS = 110_000;

/**
 * The model's default (high) thinking took over 90 s on an 8-week plan and
 * hit the deadline. The plan is laid out by the prompt's rules and checked
 * by `validateDraft`, so low thinking is enough and far faster.
 */
const THINKING_LEVEL = ThinkingLevel.LOW;

/** Which failure an error from the SDK is. */
export function geminiFailure(error: unknown): ProviderFailure {
  if (error instanceof ApiError && error.status === 429) return "rate_limited";
  return "unavailable";
}

export function geminiProvider(apiKey: string, model: string): PlanDraftProvider {
  const ai = new GoogleGenAI({
    apiKey,
    // No SDK retries: a 429 is shown to the user at once, and the draft
    // itself retries once on an invalid plan.
    httpOptions: { timeout: TIMEOUT_MS, retryOptions: { attempts: 1 } },
  });
  return {
    label: "Google (the Gemini API, free tier)",
    external: true,
    async generate({ prompt, signal }) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: prompt.messages.map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
          config: {
            systemInstruction: prompt.system,
            responseMimeType: "application/json",
            responseJsonSchema: DRAFT_REPLY_JSON_SCHEMA,
            temperature: 0.4,
            thinkingConfig: { thinkingLevel: THINKING_LEVEL },
            abortSignal: signal,
          },
        });
        const text = response.text;
        if (!text) throw new PlanDraftProviderError("unavailable", "Gemini returned no text.");
        return text;
      } catch (error) {
        if (error instanceof PlanDraftProviderError) throw error;
        const failure = geminiFailure(error);
        throw new PlanDraftProviderError(
          failure,
          `Gemini (${model}) failed: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
    },
  };
}
