import { afterEach, describe, expect, it } from "vitest";
import { dayOfWeekOf } from "@/lib/plan-dates";
import {
  COPY_WEEK_MAX_WEEKS,
  REPEAT_MAX_WEEKS,
  copyWeekTargets,
  lastRepeatDate,
  repeatWeeks,
  sameWeekdayIn,
  weeklyDates,
} from "./index";

const originalTz = process.env.TZ;
afterEach(() => {
  process.env.TZ = originalTz;
});

describe("weeklyDates", () => {
  it("lists one date per week after the workout, not the workout's own date", () => {
    expect(weeklyDates("2032-03-17", 3)).toEqual(["2032-03-24", "2032-03-31", "2032-04-07"]);
    expect(weeklyDates("2032-03-17", 0)).toEqual([]);
  });

  it("crosses month and year ends, leap days included", () => {
    expect(weeklyDates("2032-12-22", 3)).toEqual(["2032-12-29", "2033-01-05", "2033-01-12"]);
    expect(weeklyDates("2032-02-22", 2)).toEqual(["2032-02-29", "2032-03-07"]);
    expect(weeklyDates("2031-02-22", 1)).toEqual(["2031-03-01"]);
  });

  it("keeps the weekday across DST changes, whatever the process time zone", () => {
    for (const tz of ["Europe/Warsaw", "America/New_York", "Australia/Sydney", "UTC"]) {
      process.env.TZ = tz;
      // Europe springs forward on 2032-03-28 and falls back on 2032-10-31;
      // the US on 2032-03-14 and 2032-11-07; Sydney on 2032-04-04 and 2032-10-03.
      expect(weeklyDates("2032-03-25", 2)).toEqual(["2032-04-01", "2032-04-08"]);
      expect(weeklyDates("2032-10-28", 2)).toEqual(["2032-11-04", "2032-11-11"]);
      expect(weeklyDates("2032-03-10", 1)).toEqual(["2032-03-17"]);
      const year = weeklyDates("2032-01-07", REPEAT_MAX_WEEKS);
      expect(year.every((d) => dayOfWeekOf(d) === dayOfWeekOf("2032-01-07"))).toBe(true);
    }
  });

  it("rejects a negative or fractional count", () => {
    expect(() => weeklyDates("2032-03-17", -1)).toThrow(RangeError);
    expect(() => weeklyDates("2032-03-17", 1.5)).toThrow(RangeError);
  });
});

describe("repeatWeeks", () => {
  it("counts the copies on or before the end date", () => {
    expect(repeatWeeks("2032-03-17", "2032-03-24")).toEqual({ ok: true, weeks: 1 });
    expect(repeatWeeks("2032-03-17", "2032-03-30")).toEqual({ ok: true, weeks: 1 });
    expect(repeatWeeks("2032-03-17", "2032-04-07")).toEqual({ ok: true, weeks: 3 });
    expect(repeatWeeks("2032-12-29", "2033-01-12")).toEqual({ ok: true, weeks: 2 });
  });

  it("needs an end date at least a week after the workout", () => {
    expect(repeatWeeks("2032-03-17", "2032-03-23").ok).toBe(false);
    expect(repeatWeeks("2032-03-17", "2032-03-17").ok).toBe(false);
    expect(repeatWeeks("2032-03-17", "2032-03-01").ok).toBe(false);
    expect(repeatWeeks("2032-03-17", "").ok).toBe(false);
    expect(repeatWeeks("2032-03-17", "2032-02-30").ok).toBe(false);
  });

  it(`allows at most ${REPEAT_MAX_WEEKS} weeks`, () => {
    expect(lastRepeatDate("2032-03-17")).toBe("2033-03-16");
    expect(repeatWeeks("2032-03-17", "2033-03-16")).toEqual({ ok: true, weeks: 52 });
    expect(repeatWeeks("2032-03-17", "2033-03-17")).toEqual({
      ok: false,
      message: "Repeat for at most 52 weeks.",
    });
  });
});

describe("copyWeekTargets", () => {
  it("lists the Monday of each target week", () => {
    expect(copyWeekTargets("2032-03-15", "2032-03-22", 1)).toEqual({
      ok: true,
      targetMondays: ["2032-03-22"],
    });
    expect(copyWeekTargets("2032-12-20", "2032-12-27", 3)).toEqual({
      ok: true,
      targetMondays: ["2032-12-27", "2033-01-03", "2033-01-10"],
    });
    // Copying backwards is fine too.
    expect(copyWeekTargets("2032-03-15", "2032-03-01", 2)).toEqual({
      ok: true,
      targetMondays: ["2032-03-01", "2032-03-08"],
    });
  });

  it(`allows 1–${COPY_WEEK_MAX_WEEKS} weeks`, () => {
    const twelve = copyWeekTargets("2032-03-15", "2032-03-22", COPY_WEEK_MAX_WEEKS);
    expect(twelve.ok && twelve.targetMondays).toHaveLength(12);
    expect(copyWeekTargets("2032-03-15", "2032-03-22", 13).ok).toBe(false);
    expect(copyWeekTargets("2032-03-15", "2032-03-22", 0).ok).toBe(false);
    expect(copyWeekTargets("2032-03-15", "2032-03-22", 1.5).ok).toBe(false);
  });

  it("needs Mondays and a target range that leaves out the source week", () => {
    expect(copyWeekTargets("2032-03-16", "2032-03-22", 1).ok).toBe(false);
    expect(copyWeekTargets("2032-03-15", "2032-03-23", 1).ok).toBe(false);
    expect(copyWeekTargets("2032-03-15", "2032-03-15", 1).ok).toBe(false);
    expect(copyWeekTargets("2032-03-15", "2032-03-08", 2).ok).toBe(false);
  });
});

describe("sameWeekdayIn", () => {
  it("moves a date to the same weekday of another week", () => {
    expect(sameWeekdayIn("2032-03-15", "2032-03-22")).toBe("2032-03-22"); // Monday
    expect(sameWeekdayIn("2032-03-21", "2032-12-27")).toBe("2033-01-02"); // Sunday, over new year
    expect(sameWeekdayIn("2032-03-24", "2032-03-29")).toBe("2032-03-31"); // over EU DST
  });

  it("needs a Monday", () => {
    expect(() => sameWeekdayIn("2032-03-15", "2032-03-23")).toThrow(RangeError);
  });
});
