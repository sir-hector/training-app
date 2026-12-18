import { describe, expect, it } from "vitest";
import type { Exercise } from "@/lib/workout-structure";
import {
  estimatedOneRepMax,
  exerciseHistories,
  formatKg,
  formatSet,
  normalizeExerciseName,
  recordsByWorkout,
  type HistoryWorkout,
} from "./index";

const TODAY = "2026-12-18";

let n = 0;
function strength(date: string, ...exercises: Exercise[]): HistoryWorkout {
  n += 1;
  return { id: `w${n}`, date, structure: { kind: "strength", exercises } };
}
const done = (name: string, ...sets: [number, number?][]): Exercise => ({
  name,
  done: true,
  sets: sets.map(([reps, weightKg]) => (weightKg === undefined ? { reps } : { reps, weightKg })),
});
const undone = (name: string, ...sets: [number, number?][]): Exercise => ({
  ...done(name, ...sets),
  done: undefined,
});

describe("estimatedOneRepMax", () => {
  it("uses Epley, rounded to 0.5 kg", () => {
    expect(estimatedOneRepMax({ reps: 5, weightKg: 100 })).toBe(116.5); // 116.67
    expect(estimatedOneRepMax({ reps: 10, weightKg: 60 })).toBe(80);
    expect(estimatedOneRepMax({ reps: 3, weightKg: 62.5 })).toBe(69); // 68.75
    expect(estimatedOneRepMax({ reps: 12, weightKg: 50 })).toBe(70);
  });

  it("takes a single as its own weight", () => {
    expect(estimatedOneRepMax({ reps: 1, weightKg: 140 })).toBe(140);
    expect(estimatedOneRepMax({ reps: 1, weightKg: 102.3 })).toBe(102.5);
  });

  it("has no estimate past 12 reps or without a weight", () => {
    expect(estimatedOneRepMax({ reps: 13, weightKg: 50 })).toBeNull();
    expect(estimatedOneRepMax({ reps: 5 })).toBeNull();
  });
});

describe("normalizeExerciseName", () => {
  it("ignores case and whitespace", () => {
    expect(normalizeExerciseName("Back squat")).toBe("back squat");
    expect(normalizeExerciseName("  back   SQUAT ")).toBe("back squat");
    expect(normalizeExerciseName("back\tsquat")).toBe("back squat");
  });

  it("merges sessions written differently into one exercise", () => {
    const [h, ...rest] = exerciseHistories(
      [
        strength("2026-12-01", done("Back squat", [5, 100])),
        strength("2026-12-08", done("back  squat", [5, 110])),
      ],
      TODAY,
    );
    expect(rest).toEqual([]);
    expect(h.sessions).toHaveLength(2);
    expect(h.name).toBe("back  squat");
  });
});

describe("exerciseHistories: personal records", () => {
  it("never makes the first session a PR", () => {
    const [h] = exerciseHistories([strength("2026-12-01", done("Squat", [5, 100]))], TODAY);
    expect(h.sessions[0].records).toEqual([]);
  });

  it("marks a heavier session as an est. 1RM and weight PR", () => {
    const [h] = exerciseHistories(
      [
        strength("2026-12-01", done("Squat", [5, 100])),
        strength("2026-12-08", done("Squat", [5, 105])),
      ],
      TODAY,
    );
    expect(h.sessions.map((s) => s.records)).toEqual([[], ["e1rm", "weight"]]);
    expect(h.bestE1rm).toBe(122.5);
    expect(h.heaviestKg).toBe(105);
  });

  it("does not count a tie as a PR", () => {
    const [h] = exerciseHistories(
      [
        strength("2026-12-01", done("Squat", [5, 100])),
        strength("2026-12-08", done("Squat", [5, 100])),
      ],
      TODAY,
    );
    expect(h.sessions[1].records).toEqual([]);
  });

  it("compares est. 1RM after rounding, so a rounding tie is not a PR", () => {
    // 100 × 5 → 116.67 → 116.5; 116.5 × 1 → 116.5.
    const [h] = exerciseHistories(
      [
        strength("2026-12-01", done("Squat", [5, 100])),
        strength("2026-12-08", done("Squat", [1, 116.5])),
      ],
      TODAY,
    );
    expect(h.sessions[1].records).toEqual(["weight"]);
  });

  it("keeps est. 1RM and heaviest weight apart", () => {
    const [h] = exerciseHistories(
      [
        strength("2026-12-01", done("Squat", [10, 100])), // e1rm 133.5
        strength("2026-12-08", done("Squat", [1, 120])), // heavier, lower e1rm
      ],
      TODAY,
    );
    expect(h.sessions[1].records).toEqual(["weight"]);
  });

  it("ignores exercises that aren't ticked done", () => {
    const [h] = exerciseHistories(
      [
        strength("2026-12-01", done("Squat", [5, 100])),
        strength("2026-12-08", undone("Squat", [5, 200]), done("Press", [5, 50])),
        strength("2026-12-15", done("Squat", [5, 105])),
      ],
      TODAY,
    );
    expect(h.key).toBe("squat");
    expect(h.sessions.map((s) => s.date)).toEqual(["2026-12-01", "2026-12-15"]);
    expect(h.sessions[1].records).toContain("e1rm");
  });

  it("ignores future workouts and non-strength structures", () => {
    const histories = exerciseHistories(
      [
        strength("2026-12-19", done("Squat", [5, 100])),
        { id: "run", date: "2026-12-01", structure: { kind: "endurance", distanceKm: 10 } },
        { id: "none", date: "2026-12-01", structure: null },
      ],
      TODAY,
    );
    expect(histories).toEqual([]);
  });

  it("counts bodyweight sets for a reps record only", () => {
    const [h] = exerciseHistories(
      [
        strength("2026-12-01", done("Pull-up", [8])),
        strength("2026-12-08", done("Pull-up", [10])),
        strength("2026-12-15", done("Pull-up", [10])),
      ],
      TODAY,
    );
    expect(h.sessions.map((s) => s.records)).toEqual([[], ["reps"], []]);
    expect(h.bestE1rm).toBeNull();
    expect(h.heaviestKg).toBeNull();
    expect(h.bodyweightReps).toBe(10);
    expect(h.sessions[1].e1rm).toBeNull();
  });

  it("does not make the first weighted session a PR after bodyweight ones", () => {
    const [h] = exerciseHistories(
      [
        strength("2026-12-01", done("Dip", [10])),
        strength("2026-12-08", done("Dip", [5, 20])),
        strength("2026-12-15", done("Dip", [5, 25])),
      ],
      TODAY,
    );
    expect(h.sessions.map((s) => s.records)).toEqual([[], [], ["e1rm", "weight"]]);
  });

  it("still counts heaviest weight for sets past 12 reps", () => {
    const [h] = exerciseHistories(
      [
        strength("2026-12-01", done("Curl", [15, 10])),
        strength("2026-12-08", done("Curl", [15, 12])),
      ],
      TODAY,
    );
    expect(h.sessions[1].e1rm).toBeNull();
    expect(h.sessions[1].records).toEqual(["weight"]);
  });

  it("picks the session's best set and merges an exercise listed twice", () => {
    const w = strength("2026-12-01", done("Squat", [5, 100], [3, 110]), done("squat", [1, 125]));
    const [h] = exerciseHistories([w], TODAY);
    expect(h.sessions).toHaveLength(1);
    expect(h.sessions[0].bestSet).toEqual({ reps: 1, weightKg: 125 });
    expect(h.sessions[0].e1rm).toBe(125);
  });

  it("orders same-day workouts as given", () => {
    const a = strength("2026-12-01", done("Squat", [5, 100]));
    const b = strength("2026-12-01", done("Squat", [5, 110]));
    const [h] = exerciseHistories([a, b], TODAY);
    expect(h.sessions.map((s) => s.workoutId)).toEqual([a.id, b.id]);
    expect(h.sessions[1].records).toEqual(["e1rm", "weight"]);
  });

  it("lists exercises most recent first and remembers the latest name", () => {
    const histories = exerciseHistories(
      [
        strength("2026-12-10", done("Press", [5, 50])),
        strength("2026-12-01", done("squat", [5, 100])),
        strength("2026-12-12", done("Squat", [5, 100])),
        strength("2026-12-05", done("Row", [5, 60])),
      ],
      TODAY,
    );
    expect(histories.map((h) => [h.name, h.lastDate])).toEqual([
      ["Squat", "2026-12-12"],
      ["Press", "2026-12-10"],
      ["Row", "2026-12-05"],
    ]);
  });
});

describe("recordsByWorkout", () => {
  it("names the exercises each workout set a record in", () => {
    const first = strength("2026-12-01", done("Squat", [5, 100]), done("Press", [5, 50]));
    const second = strength("2026-12-08", done("Squat", [5, 110]), done("Press", [5, 50]));
    expect(recordsByWorkout(exerciseHistories([first, second], TODAY))).toEqual({
      [second.id]: ["Squat"],
    });
  });

  it("keeps only workouts inside the range", () => {
    const first = strength("2026-12-01", done("Squat", [5, 100]));
    const second = strength("2026-12-08", done("Squat", [5, 110]));
    const third = strength("2026-12-15", done("Squat", [5, 120]));
    const histories = exerciseHistories([first, second, third], TODAY);
    expect(
      Object.keys(recordsByWorkout(histories, { from: "2026-12-10", to: "2026-12-31" })),
    ).toEqual([third.id]);
  });
});

describe("formatting", () => {
  it("formats sets and weights", () => {
    expect(formatSet({ reps: 5, weightKg: 102.5 })).toBe("102.5 kg × 5");
    expect(formatSet({ reps: 1 })).toBe("1 rep");
    expect(formatSet({ reps: 12 })).toBe("12 reps");
    expect(formatKg(100)).toBe("100 kg");
  });
});
