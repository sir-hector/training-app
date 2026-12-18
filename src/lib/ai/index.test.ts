import { afterEach, describe, expect, it, vi } from "vitest";
import { draftPlan, fakeProvider, getPlanDraftProvider, PlanDraftProviderError } from "./index";
import type { PlanPrompt } from "./prompt";
import type { PlanDraftProvider } from "./provider";
import { RACE_PROFILE } from "./test-fixtures";

const OPTIONS = { weeks: 2, today: "2026-12-16" };

/** Answers with `replies` in turn (the fake's plan for "fake"), recording each prompt. */
function scripted(replies: (string | Error)[]) {
  const prompts: PlanPrompt[] = [];
  const provider: PlanDraftProvider = {
    label: "scripted",
    external: true,
    async generate(input) {
      prompts.push(input.prompt);
      const reply = replies[prompts.length - 1];
      if (reply instanceof Error) throw reply;
      return reply === "fake" ? fakeProvider.generate(input) : reply;
    },
  };
  return { provider, prompts };
}

describe("draftPlan", () => {
  it("returns the first valid plan without retrying", async () => {
    const { provider, prompts } = scripted(["fake"]);
    const stages: string[] = [];
    const result = await draftPlan(RACE_PROFILE, null, {
      ...OPTIONS,
      provider,
      onStage: (s) => stages.push(s),
    });
    expect(result).toMatchObject({ ok: true, plan: { weeks: 2 } });
    expect(prompts).toHaveLength(1);
    expect(stages).toEqual(["drafting"]);
  });

  it("retries once with the problems fed back, then succeeds", async () => {
    const bad = JSON.stringify({ weeks: [{ week: 1, sessions: [] }] });
    const { provider, prompts } = scripted([bad, "fake"]);
    const stages: string[] = [];
    const result = await draftPlan(RACE_PROFILE, null, {
      ...OPTIONS,
      provider,
      onStage: (s) => stages.push(s),
    });
    expect(result.ok).toBe(true);
    expect(stages).toEqual(["drafting", "retrying"]);

    // The second prompt is the first conversation, the bad reply, and what to fix.
    const [first, second] = prompts;
    expect(second.system).toBe(first.system);
    expect(second.messages.slice(0, 2)).toEqual([...first.messages, { role: "model", text: bad }]);
    const feedback = second.messages[2];
    expect(feedback.role).toBe("user");
    expect(feedback.text).toContain("- Give exactly 2 weeks, numbered 1 to 2, each once.");
    expect(feedback.text).toContain("- Week 1: 0 run sessions, the athlete asked for exactly 2.");
  });

  it("gives up after a second bad reply, with its problems", async () => {
    const { provider, prompts } = scripted(["not json", "still not json"]);
    const result = await draftPlan(RACE_PROFILE, null, { ...OPTIONS, provider });
    expect(result).toEqual({
      ok: false,
      failure: "invalid",
      errors: ["The reply wasn't valid JSON. Reply with the JSON object only."],
    });
    expect(prompts).toHaveLength(2);
  });

  it("reports a rate limit at once, without retrying", async () => {
    const { provider, prompts } = scripted([
      new PlanDraftProviderError("rate_limited", "quota exceeded"),
    ]);
    const result = await draftPlan(RACE_PROFILE, null, { ...OPTIONS, provider });
    expect(result).toEqual({ ok: false, failure: "rate_limited", errors: ["quota exceeded"] });
    expect(prompts).toHaveLength(1);
  });

  it("lets unexpected errors through", async () => {
    const { provider } = scripted([new TypeError("bug")]);
    await expect(draftPlan(RACE_PROFILE, null, { ...OPTIONS, provider })).rejects.toThrow("bug");
  });
});

describe("getPlanDraftProvider", () => {
  afterEach(() => vi.unstubAllEnvs());

  function stub(env: Record<string, string>) {
    for (const name of ["AI_PROVIDER", "GEMINI_API_KEY", "GEMINI_MODEL", "NEXT_PUBLIC_APP_ENV"]) {
      vi.stubEnv(name, env[name] ?? "");
    }
  }

  it("is the fake without a key", () => {
    stub({});
    expect(getPlanDraftProvider()).toBe(fakeProvider);
  });

  it("is off in production without a key, rather than passing a fake plan off as AI", () => {
    stub({ NEXT_PUBLIC_APP_ENV: "production" });
    expect(getPlanDraftProvider()).toBeNull();
  });

  it("is Gemini with a key", () => {
    stub({ GEMINI_API_KEY: "test-key", NEXT_PUBLIC_APP_ENV: "production" });
    const provider = getPlanDraftProvider();
    expect(provider?.label).toBe("Google (the Gemini API, free tier)");
    expect(provider?.external).toBe(true);
  });

  it("can be forced to the fake, and refuses unknown providers", () => {
    stub({ GEMINI_API_KEY: "test-key", AI_PROVIDER: "fake" });
    expect(getPlanDraftProvider()).toBe(fakeProvider);
    stub({ AI_PROVIDER: "gemini" });
    expect(() => getPlanDraftProvider()).toThrow("GEMINI_API_KEY must be set");
    stub({ AI_PROVIDER: "claude" });
    expect(() => getPlanDraftProvider()).toThrow("AI_PROVIDER must be one of gemini, fake");
  });
});
