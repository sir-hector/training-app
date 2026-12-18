import { describe, expect, it } from "vitest";
import { fakeDraft } from "./fake";
import { planDraftRequest } from "./request";
import type { DraftSession } from "./response";
import { RACE_PROFILE, STRENGTH_PROFILE } from "./test-fixtures";
import { validateDraft } from "./validate";

const TODAY = "2026-12-16";
// Race on Saturday (weekday 5) of week 3.
const race = planDraftRequest(
  RACE_PROFILE,
  { date: "2027-01-09", distanceM: 10000 },
  { weeks: 3, today: TODAY },
);
const noRace = planDraftRequest(RACE_PROFILE, null, { weeks: 2, today: TODAY });

const run = (weekday: number, durationMin = 40): DraftSession => ({
  weekday,
  type: "run",
  durationMin,
  notes: "Easy.",
  structure: { kind: "endurance", durationMin },
});
const strength = (weekday: number): DraftSession => ({
  weekday,
  type: "strength",
  durationMin: 45,
  notes: "",
  structure: {
    kind: "strength",
    exercises: [{ name: "Squat", sets: [{ reps: 5, weightKg: 80 }] }],
  },
});

/** Two runs and a strength session on Tuesday, Thursday and Saturday. */
const goodWeek = (week: number) => ({ week, sessions: [run(1), strength(3), run(5, 90)] });
// Untyped on purpose: the tests send replies a model might get wrong.
const reply = (weeks: unknown[]) => JSON.stringify({ weeks });

function errorsOf(text: string, request = noRace): string[] {
  const result = validateDraft(text, request);
  if (result.ok) throw new Error("expected errors");
  return result.errors;
}

describe("validateDraft", () => {
  it("accepts a plan that follows the profile, as plan days with the length in the notes", () => {
    const result = validateDraft(reply([goodWeek(2), goodWeek(1)]), noRace);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.weeks).toBe(2);
    expect(result.plan.days).toHaveLength(6);
    expect(result.plan.days[0]).toEqual({
      weekIndex: 0,
      dayOfWeek: 1,
      type: "run",
      notes: "About 40 min. Easy.",
      structure: { kind: "endurance", durationMin: 40 },
    });
    expect(result.plan.days[1].notes).toBe("About 45 min.");
  });

  it("rejects text that isn't JSON, or isn't the schema", () => {
    expect(errorsOf("Here is your plan: {")).toEqual([
      "The reply wasn't valid JSON. Reply with the JSON object only.",
    ]);
    const bad = errorsOf(
      JSON.stringify({ weeks: [{ week: 1, sessions: [{ ...run(1), type: "swim" }] }] }),
    );
    expect(bad[0]).toMatch(/^weeks\.0\.sessions\.0\.type: /);
  });

  it("wants every week, numbered from 1", () => {
    expect(errorsOf(reply([goodWeek(1), goodWeek(3)]))).toEqual([
      "Give exactly 2 weeks, numbered 1 to 2, each once.",
    ]);
  });

  it("only uses the available weekdays", () => {
    const week = { week: 1, sessions: [run(0), strength(3), run(5)] };
    expect(errorsOf(reply([week, goodWeek(2)]))).toEqual([
      "Week 1, Monday run: the athlete can't train on Monday.",
    ]);
  });

  it("matches the sessions per sport, every week", () => {
    const week = { week: 2, sessions: [run(1), run(3), run(5)] };
    expect(errorsOf(reply([goodWeek(1), week]))).toEqual([
      "Week 2: 3 run sessions, the athlete asked for exactly 2.",
      "Week 2: 0 strength sessions, the athlete asked for exactly 1.",
    ]);
  });

  it("keeps to one session a day and to each day's minutes", () => {
    const week = { week: 1, sessions: [run(1, 75), strength(3), run(3)] };
    expect(errorsOf(reply([week, goodWeek(2)]))).toEqual([
      "Week 1, Tuesday: 75 min planned, but at most 60 min that day.",
      "Week 1, Thursday: 2 sessions, but at most 1 a day.",
    ]);
  });

  it("allows two a day when the profile does, within the day's minutes", () => {
    const request = planDraftRequest(STRENGTH_PROFILE, null, { weeks: 1, today: TODAY });
    const mobility: DraftSession = {
      weekday: 0,
      type: "mobility",
      durationMin: 10,
      notes: "Hips.",
    };
    const bike: DraftSession = { ...run(6, 60), type: "bike" };
    const ok = [{ ...strength(0), durationMin: 20 }, mobility, strength(6), bike];
    expect(validateDraft(reply([{ week: 1, sessions: ok }]), request).ok).toBe(true);

    const tooLong = [strength(0), mobility, strength(6), bike];
    expect(errorsOf(reply([{ week: 1, sessions: tooLong }]), request)).toEqual([
      "Week 1, Monday: 55 min planned, but at most 30 min that day.",
    ]);
  });

  it("checks each structure with the workout-structure schema", () => {
    const week = {
      week: 1,
      sessions: [
        run(1),
        { ...strength(3), structure: { kind: "strength", exercises: [] } },
        { ...run(5), structure: { kind: "endurance", targetPace: "fast" } },
      ],
    };
    expect(errorsOf(reply([week, goodWeek(2)]))).toEqual([
      "weeks.0.sessions.1.structure.exercises: Add at least one exercise",
      "weeks.0.sessions.2.structure.targetPace: Pace must look like 4:30 (min:sec per km)",
    ]);
  });

  it("wants a structure of the type's kind, and none for mobility", () => {
    const week = {
      week: 1,
      sessions: [
        { ...run(1), structure: null },
        { ...strength(3), structure: { kind: "endurance", durationMin: 45 } },
        run(5),
      ],
    };
    expect(errorsOf(reply([week, goodWeek(2)]))).toEqual([
      'Week 1, Tuesday run: add a "endurance" structure.',
      "Week 1, Thursday strength: structure: These details don't match the workout type.",
    ]);
  });

  it("lets the race week taper, with nothing on or after race day", () => {
    const taper = { week: 3, sessions: [run(1), run(3, 20)] };
    expect(validateDraft(reply([goodWeek(1), goodWeek(2), taper]), race).ok).toBe(true);

    const raceDay = { week: 3, sessions: [run(1), run(5, 60)] };
    expect(errorsOf(reply([goodWeek(1), goodWeek(2), raceDay]), race)).toEqual([
      "Week 3, Saturday run: the race is on Saturday of week 3; plan nothing on or after race day.",
    ]);
    const tooMany = { week: 3, sessions: [run(1), run(3), { ...run(1), weekday: 3 }] };
    expect(errorsOf(reply([goodWeek(1), goodWeek(2), tooMany]), race)).toContain(
      "Week 3 (race week): 3 run sessions, at most 2.",
    );
  });
});

describe("fakeDraft", () => {
  it.each([
    ["a race plan", race],
    [
      "a race on the first available day",
      planDraftRequest(
        RACE_PROFILE,
        { date: "2027-01-05", distanceM: null },
        { weeks: 2, today: TODAY },
      ),
    ],
    ["a plan without a race", noRace],
    [
      "two a day, with short days",
      planDraftRequest(STRENGTH_PROFILE, null, { weeks: 4, today: TODAY }),
    ],
  ])("passes validation: %s", (_name, request) => {
    const text = JSON.stringify(fakeDraft(request));
    expect(validateDraft(text, request)).toMatchObject({ ok: true });
    // Deterministic.
    expect(JSON.stringify(fakeDraft(request))).toBe(text);
  });
});
