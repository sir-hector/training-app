import { describe, expect, it } from "vitest";
import {
  PROFILE_LIMITS,
  SPORT_WORKOUT_TYPE,
  SPORTS,
  maxSessions,
  parseStoredProfile,
  profileFieldErrors,
  totalSessions,
  trainingProfileSchema,
  type TrainingProfileInput,
} from "./schema";
import { WORKOUT_TYPES } from "@/lib/workout-types";

const EVENT_ID = "6f1c2b1e-8c1a-4a57-9a3e-0e6f5a8b9c10";

function valid(): TrainingProfileInput {
  return {
    goal: { kind: "race", eventId: EVENT_ID, target: "sub-4h" },
    current: {
      experience: "intermediate",
      running: {
        weeklyKm: 35,
        recentResult: { distance: "half", timeSeconds: 1 * 3600 + 52 * 60 },
        longestRunKm: 18,
      },
      lifts: [{ name: "Squat", kg: 100, reps: 5 }],
      limitations: "Left knee after long runs",
    },
    availability: {
      days: [
        { weekday: 5, maxMinutes: 120 },
        { weekday: 0, maxMinutes: 60 },
        { weekday: 2, maxMinutes: null },
      ],
      sessions: { run: 2, bike: 0, strength: 1, mobility: 0 },
      twoPerDay: false,
      equipment: "gym",
    },
  };
}

function errorsOf(input: unknown): Record<string, string> {
  const parsed = trainingProfileSchema.safeParse(input);
  if (parsed.success) return {};
  return profileFieldErrors(parsed.error);
}

describe("trainingProfileSchema", () => {
  it("accepts a full profile and sorts the days Monday first", () => {
    const parsed = trainingProfileSchema.parse(valid());
    expect(parsed.availability.days.map((d) => d.weekday)).toEqual([0, 2, 5]);
    expect(parsed.goal).toEqual({ kind: "race", eventId: EVENT_ID, target: "sub-4h" });
  });

  describe("optional sections", () => {
    it("treats no running answers, no lifts and blank text as skipped", () => {
      const input = valid();
      input.goal = { kind: "general_fitness", eventId: null, target: "   " };
      input.current = {
        experience: "beginner",
        running: { weeklyKm: null, recentResult: null, longestRunKm: null },
        lifts: [],
        limitations: "",
      };
      const parsed = trainingProfileSchema.parse(input);
      expect(parsed.goal.target).toBeNull();
      expect(parsed.current).toEqual({
        experience: "beginner",
        running: null,
        lifts: [],
        limitations: null,
      });
    });

    it("accepts a skipped running section as null", () => {
      const input = valid();
      input.current.running = null;
      expect(trainingProfileSchema.parse(input).current.running).toBeNull();
    });

    it("keeps a partly filled running section", () => {
      const input = valid();
      input.current.running = { weeklyKm: 20, recentResult: null, longestRunKm: null };
      expect(trainingProfileSchema.parse(input).current.running).toEqual({
        weeklyKm: 20,
        recentResult: null,
        longestRunKm: null,
      });
    });

    it("requires the goal, experience, days and equipment", () => {
      const errors = errorsOf({
        goal: { eventId: null, target: null },
        current: { running: null, lifts: [], limitations: null },
        availability: {
          days: [],
          sessions: { run: 1, bike: 0, strength: 0, mobility: 0 },
          twoPerDay: false,
        },
      });
      expect(errors).toMatchObject({
        "goal.kind": "Pick a goal",
        "current.experience": "Pick your experience",
        "availability.days": "Pick at least one day",
        "availability.equipment": "Pick your equipment",
      });
    });
  });

  describe("goal", () => {
    it("links an event to a race only", () => {
      const input = valid();
      input.goal = { kind: "strength", eventId: EVENT_ID, target: null };
      expect(errorsOf(input)).toEqual({ "goal.eventId": "Only a race links to an event" });
    });

    it("rejects an event id that isn't a uuid", () => {
      const input = valid();
      input.goal.eventId = "nope";
      expect(errorsOf(input)).toHaveProperty("goal.eventId");
    });

    it("limits the target to 120 characters", () => {
      const input = valid();
      input.goal.target = "x".repeat(PROFILE_LIMITS.targetMaxLength);
      expect(errorsOf(input)).toEqual({});
      input.goal.target = "x".repeat(PROFILE_LIMITS.targetMaxLength + 1);
      expect(errorsOf(input)).toEqual({ "goal.target": "Keep the target to 120 characters" });
    });
  });

  describe("current state", () => {
    it("limits limitations to 500 characters", () => {
      const input = valid();
      input.current.limitations = "x".repeat(PROFILE_LIMITS.limitationsMaxLength + 1);
      expect(errorsOf(input)).toEqual({
        "current.limitations": "Keep limitations to 500 characters",
      });
    });

    it("takes at most 5 lifts, each named with kg and whole reps", () => {
      const input = valid();
      input.current.lifts = Array.from({ length: 6 }, () => ({ name: "Squat", kg: 100, reps: 5 }));
      expect(errorsOf(input)).toEqual({ "current.lifts": "Add at most 5 lifts" });

      input.current.lifts = [{ name: " ", kg: 501, reps: 2.5 }];
      expect(errorsOf(input)).toEqual({
        "current.lifts.0.name": "Name the lift",
        "current.lifts.0.kg": "Weight must be 0–500 kg",
        "current.lifts.0.reps": "Reps must be 1–100",
      });
    });

    it("accepts a bodyweight lift at 0 kg", () => {
      const input = valid();
      input.current.lifts = [{ name: "Pull-up", kg: 0, reps: 8 }];
      expect(errorsOf(input)).toEqual({});
    });

    it("checks running numbers and the recent result", () => {
      const input = valid();
      input.current.running = {
        weeklyKm: Number.NaN,
        recentResult: { distance: "ultra" as never, timeSeconds: 30 },
        longestRunKm: 301,
      };
      expect(errorsOf(input)).toEqual({
        "current.running.weeklyKm": "Weekly km must be 0–500",
        "current.running.recentResult.distance": "Pick the distance",
        "current.running.recentResult.timeSeconds": "Enter the time as h:mm:ss or mm:ss",
        "current.running.longestRunKm": "Longest run must be 0–300 km",
      });
    });

    it("has no place for body weight", () => {
      const input = { ...valid(), current: { ...valid().current, weightKg: 80 } };
      expect(trainingProfileSchema.parse(input).current).not.toHaveProperty("weightKg");
    });
  });

  describe("availability", () => {
    it("fits one session a day on the picked days", () => {
      const input = valid();
      // 3 days, 3 sessions: fits.
      expect(errorsOf(input)).toEqual({});
      input.availability.sessions = { run: 3, bike: 0, strength: 1, mobility: 0 };
      expect(errorsOf(input)).toEqual({
        "availability.sessions":
          "4 sessions don't fit: 3 days fit 3 sessions. Pick more days, fewer sessions, or allow two sessions a day.",
      });
    });

    it("fits two a day only when the user allows it", () => {
      const input = valid();
      input.availability.sessions = { run: 3, bike: 1, strength: 1, mobility: 1 };
      input.availability.twoPerDay = true;
      expect(errorsOf(input)).toEqual({});
      input.availability.sessions.mobility = 2;
      expect(errorsOf(input)).toEqual({
        "availability.sessions":
          "7 sessions don't fit: 3 days fit 6 sessions. Pick more days or fewer sessions.",
      });
    });

    it("needs at least one session", () => {
      const input = valid();
      input.availability.sessions = { run: 0, bike: 0, strength: 0, mobility: 0 };
      expect(errorsOf(input)).toEqual({ "availability.sessions": "Plan at least one session" });
    });

    it("limits sessions per sport and session length", () => {
      const input = valid();
      input.availability.sessions.run = 15;
      input.availability.days[0].maxMinutes = 5;
      expect(errorsOf(input)).toMatchObject({
        "availability.sessions.run": "Sessions must be 0–14",
        "availability.days.0.maxMinutes": "Minutes must be 10–600",
      });
    });

    it("takes each weekday once", () => {
      const input = valid();
      input.availability.days.push({ weekday: 0, maxMinutes: null });
      expect(errorsOf(input)).toEqual({ "availability.days": "Each day once" });
    });
  });
});

describe("session helpers", () => {
  it("sums the week and computes what fits", () => {
    expect(totalSessions({ run: 3, bike: 1, strength: 1, mobility: 0 })).toBe(5);
    expect(maxSessions(4, false)).toBe(4);
    expect(maxSessions(4, true)).toBe(8);
  });

  it("maps every sport to an existing workout type", () => {
    for (const sport of SPORTS) expect(WORKOUT_TYPES).toContain(SPORT_WORKOUT_TYPE[sport]);
  });
});

describe("parseStoredProfile", () => {
  it("reads a valid stored profile and drops one that no longer fits", () => {
    const stored = trainingProfileSchema.parse(valid());
    expect(parseStoredProfile(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
    expect(parseStoredProfile({ goal: { kind: "race" } })).toBeNull();
    expect(parseStoredProfile(null)).toBeNull();
  });
});
