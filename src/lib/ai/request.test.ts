import { describe, expect, it } from "vitest";
import {
  AI_PLAN_DEFAULT_WEEKS,
  AI_PLAN_MAX_WEEKS,
  defaultDraftWeeks,
  planDraftRequest,
} from "./request";
import { RACE_PROFILE } from "./test-fixtures";

describe("defaultDraftWeeks", () => {
  const TODAY = "2026-12-16"; // Wednesday

  it("runs from next Monday through the race's week", () => {
    expect(defaultDraftWeeks({ date: "2027-01-23", distanceM: null }, TODAY)).toBe(5);
    // Race next week: a one-week plan.
    expect(defaultDraftWeeks({ date: "2026-12-24", distanceM: null }, TODAY)).toBe(1);
  });

  it("is one week for a race this week, and capped for a far one", () => {
    expect(defaultDraftWeeks({ date: "2026-12-19", distanceM: null }, TODAY)).toBe(1);
    expect(defaultDraftWeeks({ date: "2028-01-01", distanceM: null }, TODAY)).toBe(
      AI_PLAN_MAX_WEEKS,
    );
  });

  it("uses the default without an upcoming race", () => {
    expect(defaultDraftWeeks(null, TODAY)).toBe(AI_PLAN_DEFAULT_WEEKS);
    expect(defaultDraftWeeks({ date: "2026-12-01", distanceM: null }, TODAY)).toBe(
      AI_PLAN_DEFAULT_WEEKS,
    );
  });
});

describe("planDraftRequest", () => {
  it("refuses a length outside 1–16 weeks", () => {
    const options = { today: "2026-12-16" };
    expect(() => planDraftRequest(RACE_PROFILE, null, { ...options, weeks: 0 })).toThrow(
      RangeError,
    );
    expect(() => planDraftRequest(RACE_PROFILE, null, { ...options, weeks: 17 })).toThrow(
      RangeError,
    );
  });
});
