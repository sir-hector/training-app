import { describe, expect, it } from "vitest";
import type { GoalEvent } from "@/lib/training-profile";
import type { TrainingProfile } from "@/lib/training-profile/schema";
import { draftPlan, fakeProvider, type PlanDraftProvider } from "./index";
import { buildPrompt, describeRequest, type PlanPrompt } from "./prompt";
import { planDraftRequest, type PlanDraftRequest } from "./request";
import { RACE_PROFILE, STRENGTH_PROFILE } from "./test-fixtures";

// Wednesday. The race is on Saturday 23 January 2027, five weeks from next Monday.
const TODAY = "2026-12-16";
const EVENT: GoalEvent = {
  id: "6f1c2b1e-8c1a-4a57-9a3e-0e6f5a8b9c10",
  name: "Ola Nordmann's Oslo Half",
  date: "2027-01-23",
  distanceM: 21097,
};

/** A provider that records what it was sent and answers like the fake. */
function capturing() {
  const sent: { request: PlanDraftRequest; prompt: PlanPrompt }[] = [];
  const provider: PlanDraftProvider = {
    label: "capture",
    external: true,
    async generate(input) {
      sent.push({ request: input.request, prompt: input.prompt });
      return fakeProvider.generate(input);
    },
  };
  return { provider, sent };
}

describe("privacy: what a provider is sent", () => {
  it("holds training data only: no event name, event id, date, or user identity", async () => {
    // Anything else that rides along on the profile must not be passed on.
    const profile = {
      ...RACE_PROFILE,
      userId: "user-1234",
      name: "Ola Nordmann",
      email: "ola@example.com",
      current: { ...RACE_PROFILE.current, email: "ola@example.com" },
    } as TrainingProfile;
    const { provider, sent } = capturing();

    const result = await draftPlan(profile, EVENT, { weeks: 5, today: TODAY, provider });
    expect(result.ok).toBe(true);
    expect(sent).toHaveLength(1);

    const everything = JSON.stringify(sent);
    for (const secret of [
      "Ola",
      "Nordmann",
      "Oslo",
      "ola@example.com",
      "user-1234",
      EVENT.id,
      "eventId",
      EVENT.date,
      "2027",
    ]) {
      expect(everything).not.toContain(secret);
    }

    // Exactly the whitelisted fields.
    const { request } = sent[0];
    expect(Object.keys(request).sort()).toEqual(["availability", "current", "goal", "weeks"]);
    expect(Object.keys(request.goal).sort()).toEqual(["kind", "race", "target"]);
    expect(Object.keys(request.current).sort()).toEqual([
      "experience",
      "lifts",
      "limitations",
      "running",
    ]);
    expect(request.goal.race).toEqual({ weekday: 5, distanceKm: 21.097 });
  });

  it("describes the goal, current state and availability", () => {
    const text = describeRequest(planDraftRequest(RACE_PROFILE, EVENT, { weeks: 5, today: TODAY }));
    expect(text).toBe(
      [
        "Plan length: 5 weeks.",
        "Goal: Race.",
        "Target: sub-1:50",
        "The plan ends on a race: Saturday of week 5, 21.097 km.",
        "Experience: Intermediate.",
        "Runs about 30 km a week.",
        "Recent result: 10 km in 49:10.",
        "Longest run in the last month: 16 km.",
        "Lift: Back squat, 80 kg × 5.",
        "Limitations: Left knee niggle on long downhills",
        "Can train on: Tuesday (weekday 1, at most 60 min); Thursday (weekday 3); Saturday (weekday 5, at most 120 min).",
        "Sessions per week: Run: 2, Bike: 0, Strength: 1, Mobility: 0.",
        "At most one session a day.",
        "Equipment: Gym.",
      ].join("\n"),
    );
  });

  it("leaves the race out when the goal isn't a race, or the event is past", () => {
    const strength = planDraftRequest(STRENGTH_PROFILE, EVENT, { weeks: 4, today: TODAY });
    expect(strength.goal.race).toBeNull();
    const past = planDraftRequest(RACE_PROFILE, EVENT, { weeks: 4, today: "2027-02-01" });
    expect(past.goal.race).toBeNull();
    expect(describeRequest(past)).not.toContain("race:");
  });

  it("puts the training data in the first message, after the rules", () => {
    const prompt = buildPrompt(
      planDraftRequest(STRENGTH_PROFILE, null, { weeks: 4, today: TODAY }),
    );
    expect(prompt.system).toContain("Reply with JSON only");
    expect(prompt.messages).toHaveLength(1);
    expect(prompt.messages[0].text).toContain("Two sessions a day is fine.");
    expect(prompt.messages[0].text).toContain("Equipment: None.");
  });
});
