import { describe, expect, it } from "vitest";
import {
  NO_CHECKIN_DAYS,
  PAIN_WINDOW_DAYS,
  READINESS_DROP_THRESHOLD,
  noCheckinFor5Days,
  painReported,
  readinessDropping,
  readinessScore,
  studentFlags,
  type FlagCheckin,
  type FlagWorkout,
} from "./index";
import { addDaysIso } from "@/lib/workout-stats";

const TODAY = "2026-12-14";
const day = (offset: number) => addDaysIso(TODAY, offset);

const workout = (
  offset: number,
  pain = false,
  painLocation: string | null = null,
): FlagWorkout => ({
  date: day(offset),
  done: true,
  pain,
  painLocation,
});

/** A check-in with the given readiness score, built as sleep + energy − soreness. */
const checkin = (offset: number, score: number): FlagCheckin => {
  // score = sleep + energy − soreness, each within 1–5, so −3 … 9.
  for (let soreness = 1; soreness <= 5; soreness++) {
    const total = score + soreness; // sleep + energy, 2–10
    const sleep = Math.min(5, Math.max(1, Math.ceil(total / 2)));
    const energy = total - sleep;
    if (energy >= 1 && energy <= 5) return { date: day(offset), sleep, energy, soreness };
  }
  throw new Error(`score ${score} not representable`);
};

describe("readinessScore", () => {
  it("is sleep + energy − soreness, null when any scale is missing", () => {
    expect(readinessScore({ date: TODAY, sleep: 4, energy: 3, soreness: 2 })).toBe(5);
    expect(readinessScore({ date: TODAY, sleep: null, energy: 3, soreness: 2 })).toBeNull();
    expect(readinessScore({ date: TODAY, sleep: 4, energy: 3, soreness: null })).toBeNull();
  });
});

describe("painReported", () => {
  it("flags pain on a workout within the last 7 days, with where and when", () => {
    const flag = painReported([workout(-2, true, "left knee")], TODAY);
    expect(flag).toEqual({
      kind: "pain_reported",
      label: "Pain reported",
      detail: "left knee, 2 days ago",
    });
  });

  it("boundary: the 7th day back counts, the 8th does not", () => {
    expect(painReported([workout(-(PAIN_WINDOW_DAYS - 1), true)], TODAY)).not.toBeNull();
    expect(painReported([workout(-PAIN_WINDOW_DAYS, true)], TODAY)).toBeNull();
  });

  it("ignores workouts without pain and future-dated ones", () => {
    expect(painReported([workout(0), workout(-1), workout(1, true)], TODAY)).toBeNull();
  });

  it("lists every location once, newest workout sets the date", () => {
    const flag = painReported(
      [workout(-6, true, "left knee"), workout(0, true, "back"), workout(-3, true, "left knee")],
      TODAY,
    );
    expect(flag?.detail).toBe("back, left knee, today");
  });

  it("says just 'pain' when no location was given", () => {
    expect(painReported([workout(-1, true)], TODAY)?.detail).toBe("pain, yesterday");
  });
});

describe("readinessDropping", () => {
  const baseline = (score: number) => [-20, -17, -14, -10, -7, -5].map((d) => checkin(d, score));

  it("flags when the last 3 check-ins average the threshold below the previous 14 days", () => {
    const flag = readinessDropping(
      [...baseline(6), checkin(-2, 4), checkin(-1, 4), checkin(0, 4)],
      TODAY,
    );
    expect(flag).toEqual({
      kind: "readiness_dropping",
      label: "Readiness dropping",
      detail: "4 over the last 3 check-ins vs 6 before",
    });
  });

  it("boundary: a drop just under the threshold is not a flag", () => {
    const drop = READINESS_DROP_THRESHOLD;
    const recent = (score: number) => [checkin(-2, score), checkin(-1, score), checkin(0, score)];
    expect(readinessDropping([...baseline(7), ...recent(7 - drop)], TODAY)).not.toBeNull();
    // Mean 7 − 1.67: under the threshold.
    expect(
      readinessDropping(
        [...baseline(7), checkin(-2, 7 - drop), checkin(-1, 7 - drop), checkin(0, 7 - drop + 1)],
        TODAY,
      ),
    ).toBeNull();
  });

  it("needs 3 recent check-ins and at least one in the 14 days before them", () => {
    expect(readinessDropping([checkin(-10, 7), checkin(-1, 2), checkin(0, 2)], TODAY)).toBeNull();
    // Only 3 check-ins in total: they are all "recent", nothing to compare with.
    expect(readinessDropping([checkin(-2, 2), checkin(-1, 2), checkin(0, 2)], TODAY)).toBeNull();
    // The earlier check-ins are older than 14 days before the recent three.
    expect(
      readinessDropping([checkin(-30, 8), checkin(-2, 2), checkin(-1, 2), checkin(0, 2)], TODAY),
    ).toBeNull();
  });

  it("boundary: the baseline is the 14 days ending the day before the earliest recent check-in", () => {
    const recent = [checkin(-4, 2), checkin(-2, 2), checkin(0, 2)];
    // Earliest recent is day −4; baseline covers −18 … −5.
    expect(readinessDropping([checkin(-18, 8), ...recent], TODAY)).not.toBeNull();
    expect(readinessDropping([checkin(-19, 8), ...recent], TODAY)).toBeNull();
  });

  it("skips check-ins missing a scale and future-dated ones", () => {
    const partial: FlagCheckin = { date: day(0), sleep: 1, energy: 1, soreness: null };
    expect(
      readinessDropping([...baseline(7), checkin(-2, 7), checkin(-1, 7), partial], TODAY),
    ).toBeNull();
    expect(
      readinessDropping([...baseline(7), checkin(-1, 7), checkin(0, 7), checkin(1, 1)], TODAY),
    ).toBeNull();
  });

  it("no flag when readiness is steady or improving", () => {
    expect(
      readinessDropping([...baseline(5), checkin(-2, 5), checkin(-1, 5), checkin(0, 5)], TODAY),
    ).toBeNull();
    expect(
      readinessDropping([...baseline(3), checkin(-2, 7), checkin(-1, 7), checkin(0, 7)], TODAY),
    ).toBeNull();
  });
});

describe("noCheckinFor5Days", () => {
  it("flags when the latest check-in is 5 or more days back", () => {
    expect(noCheckinFor5Days([checkin(-8, 5)], TODAY)).toEqual({
      kind: "no_checkin",
      label: "No check-in for 5 days",
      detail: "last check-in 8 days ago",
    });
  });

  it("boundary: exactly 5 days flags, 4 days does not", () => {
    expect(noCheckinFor5Days([checkin(-NO_CHECKIN_DAYS, 5)], TODAY)).not.toBeNull();
    expect(noCheckinFor5Days([checkin(-(NO_CHECKIN_DAYS - 1), 5)], TODAY)).toBeNull();
  });

  it("a student who never checked in is not flagged", () => {
    expect(noCheckinFor5Days([], TODAY)).toBeNull();
  });

  it("the latest check-in counts whatever the order, future ones are ignored", () => {
    expect(noCheckinFor5Days([checkin(-9, 5), checkin(-1, 5), checkin(-6, 5)], TODAY)).toBeNull();
    expect(noCheckinFor5Days([checkin(-9, 5), checkin(3, 5)], TODAY)).not.toBeNull();
  });
});

describe("studentFlags", () => {
  it("returns the applicable flags in display order", () => {
    const flags = studentFlags(
      { workouts: [workout(-1, true, "hip")], checkins: [checkin(-10, 5)] },
      TODAY,
    );
    expect(flags.map((f) => f.kind)).toEqual(["pain_reported", "no_checkin"]);
  });

  it("is empty for a student with nothing to worry about", () => {
    expect(studentFlags({ workouts: [workout(0)], checkins: [checkin(0, 5)] }, TODAY)).toEqual([]);
  });
});
