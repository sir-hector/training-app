import { describe, expect, it } from "vitest";
import { SPORT_TYPES } from "../activity";
import {
  formatMovingTime,
  matchActivities,
  movingMinutes,
  suggestedWorkoutType,
  workoutTypesFor,
  type MatchActivity,
  type MatchWorkout,
} from "./index";

describe("workoutTypesFor", () => {
  it("maps runs, rides, strength and mobility to their workout types", () => {
    for (const sport of ["Run", "TrailRun", "VirtualRun"]) {
      expect(workoutTypesFor(sport)).toEqual(["run", "long_run", "tempo", "interval"]);
    }
    for (const sport of ["Ride", "VirtualRide", "GravelRide", "MountainBikeRide", "EBikeRide"]) {
      expect(workoutTypesFor(sport)).toEqual(["bike"]);
    }
    for (const sport of ["WeightTraining", "Crossfit", "Workout"]) {
      expect(workoutTypesFor(sport)).toEqual(["gym", "strength"]);
    }
    for (const sport of ["Yoga", "Pilates"]) expect(workoutTypesFor(sport)).toEqual(["mobility"]);
  });

  it("maps everything else to other", () => {
    for (const sport of ["Swim", "Walk", "Hike", "NordicSki", "Rowing", "EMountainBikeRide"]) {
      expect(workoutTypesFor(sport)).toEqual(["other"]);
    }
    expect(workoutTypesFor("HoverboardRace")).toEqual(["other"]);
    expect(workoutTypesFor("toString")).toEqual(["other"]);
  });

  it("gives every Strava sport type at least one workout type", () => {
    for (const sport of SPORT_TYPES) expect(workoutTypesFor(sport).length).toBeGreaterThan(0);
  });

  it("suggests the first type for a new workout", () => {
    expect(suggestedWorkoutType("TrailRun")).toBe("run");
    expect(suggestedWorkoutType("GravelRide")).toBe("bike");
    expect(suggestedWorkoutType("WeightTraining")).toBe("gym");
    expect(suggestedWorkoutType("Yoga")).toBe("mobility");
    expect(suggestedWorkoutType("Swim")).toBe("other");
  });
});

const workout = (
  id: string,
  date: string,
  type: MatchWorkout["type"],
  extra: Partial<MatchWorkout> = {},
): MatchWorkout => ({ id, date, type, structure: null, actualDurationMin: null, ...extra });

const activity = (id: number, date: string, sportType: string, movingMin = 30): MatchActivity => ({
  id,
  date,
  sportType,
  movingTimeS: movingMin * 60,
});

describe("matchActivities", () => {
  it("matches on the same day and a sport that maps to the workout's type", () => {
    const { byWorkout, unmatched } = matchActivities(
      [
        workout("tempo", "2026-12-01", "tempo"),
        workout("bike", "2026-12-01", "bike"),
        workout("gym", "2026-12-02", "gym"),
      ],
      [
        activity(1, "2026-12-01", "Run"),
        activity(2, "2026-12-01", "Ride"),
        activity(3, "2026-12-02", "WeightTraining"),
      ],
    );
    expect(Object.keys(byWorkout).sort()).toEqual(["bike", "gym", "tempo"]);
    expect(byWorkout.tempo.map((a) => a.id)).toEqual([1]);
    expect(byWorkout.bike.map((a) => a.id)).toEqual([2]);
    expect(byWorkout.gym.map((a) => a.id)).toEqual([3]);
    expect(unmatched).toEqual({});
  });

  it("never matches across days or across sports", () => {
    const { byWorkout, unmatched } = matchActivities(
      [workout("run", "2026-12-01", "run"), workout("yoga", "2026-12-01", "mobility")],
      [activity(1, "2026-12-02", "Run"), activity(2, "2026-12-01", "Ride")],
    );
    expect(byWorkout).toEqual({});
    expect(unmatched["2026-12-02"].map((a) => a.id)).toEqual([1]);
    expect(unmatched["2026-12-01"].map((a) => a.id)).toEqual([2]);
  });

  it("offers every match, closest to the planned duration first", () => {
    const { byWorkout } = matchActivities(
      [
        workout("w", "2026-12-01", "run", {
          structure: { kind: "endurance", durationMin: 45 },
        }),
      ],
      [
        activity(1, "2026-12-01", "Run", 20),
        activity(2, "2026-12-01", "TrailRun", 50),
        activity(3, "2026-12-01", "VirtualRun", 44),
      ],
    );
    expect(byWorkout.w.map((a) => a.id)).toEqual([3, 2, 1]);
  });

  it("goes by the recorded duration over the planned one, and longest first with neither", () => {
    const acts = [activity(1, "2026-12-01", "Run", 20), activity(2, "2026-12-01", "Run", 60)];
    const recorded = matchActivities(
      [
        workout("w", "2026-12-01", "run", {
          actualDurationMin: 25,
          structure: { kind: "endurance", durationMin: 60 },
        }),
      ],
      acts,
    );
    expect(recorded.byWorkout.w.map((a) => a.id)).toEqual([1, 2]);
    const none = matchActivities([workout("w", "2026-12-01", "run")], acts);
    expect(none.byWorkout.w.map((a) => a.id)).toEqual([2, 1]);
  });

  it("offers one activity on each workout it fits", () => {
    const { byWorkout } = matchActivities(
      [workout("am", "2026-12-01", "run"), workout("pm", "2026-12-01", "interval")],
      [activity(1, "2026-12-01", "Run")],
    );
    expect(byWorkout.am.map((a) => a.id)).toEqual([1]);
    expect(byWorkout.pm.map((a) => a.id)).toEqual([1]);
  });

  it("puts an unmapped sport on an 'other' workout", () => {
    const { byWorkout } = matchActivities(
      [workout("o", "2026-12-01", "other")],
      [activity(1, "2026-12-01", "Swim")],
    );
    expect(byWorkout.o.map((a) => a.id)).toEqual([1]);
  });

  it("keeps the caller's extra activity fields", () => {
    const { unmatched } = matchActivities(
      [],
      [{ ...activity(7, "2026-12-03", "Run"), name: "Morning Run" }],
    );
    expect(unmatched["2026-12-03"]).toEqual([
      { id: 7, date: "2026-12-03", sportType: "Run", movingTimeS: 1800, name: "Morning Run" },
    ]);
  });
});

describe("movingMinutes", () => {
  it("rounds to whole minutes within the feedback range", () => {
    expect(movingMinutes(2989)).toBe(50);
    expect(movingMinutes(30)).toBe(1);
    expect(movingMinutes(29)).toBeNull();
    expect(movingMinutes(0)).toBeNull();
    expect(movingMinutes(1440 * 60)).toBe(1440);
    expect(movingMinutes(1441 * 60)).toBeNull();
  });
});

describe("formatMovingTime", () => {
  it("shows minutes, and hours past the hour", () => {
    expect(formatMovingTime(2989)).toBe("50 min");
    expect(formatMovingTime(0)).toBe("0 min");
    expect(formatMovingTime(3600)).toBe("1 h 00 min");
    expect(formatMovingTime(3 * 3600 + 5 * 60 + 20)).toBe("3 h 05 min");
  });
});
