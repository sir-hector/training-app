import { describe, expect, it } from "vitest";
import {
  EFFORT_VALUES,
  EMPTY_FEEDBACK,
  formatDistanceKm,
  formatKm,
  hasFeedback,
  parseFeedbackForm,
  trainingLoad,
  workoutFeedbackSchema,
} from "./index";

function form(fields: Record<string, string | undefined>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) fd.set(k, v);
  return fd;
}

describe("workoutFeedbackSchema", () => {
  it("accepts a full report", () => {
    expect(
      workoutFeedbackSchema.parse({
        effort: 7,
        actualDurationMin: 45,
        actualDistanceM: 10_000,
        pain: true,
        painLocation: " left knee ",
        feedbackNote: "felt heavy",
      }),
    ).toEqual({
      effort: 7,
      actualDurationMin: 45,
      actualDistanceM: 10_000,
      pain: true,
      painLocation: "left knee",
      feedbackNote: "felt heavy",
    });
  });

  it("forces pain location to null when pain is off", () => {
    const out = workoutFeedbackSchema.parse({ pain: false, painLocation: "knee" });
    expect(out.pain).toBe(false);
    expect(out.painLocation).toBeNull();
  });

  it("rejects effort and duration outside their ranges", () => {
    expect(workoutFeedbackSchema.safeParse({ effort: 0 }).success).toBe(false);
    expect(workoutFeedbackSchema.safeParse({ effort: 11 }).success).toBe(false);
    expect(workoutFeedbackSchema.safeParse({ effort: 5.5 }).success).toBe(false);
    expect(workoutFeedbackSchema.safeParse({ actualDurationMin: 0 }).success).toBe(false);
    expect(workoutFeedbackSchema.safeParse({ actualDurationMin: 1441 }).success).toBe(false);
    expect(workoutFeedbackSchema.safeParse({ effort: 1, actualDurationMin: 1440 }).success).toBe(
      true,
    );
  });

  it("takes distance in metres, 0 to 1000 km", () => {
    expect(workoutFeedbackSchema.parse({ actualDistanceM: 0 }).actualDistanceM).toBe(0);
    expect(workoutFeedbackSchema.parse({ actualDistanceM: 1_000_000 }).actualDistanceM).toBe(
      1_000_000,
    );
    expect(workoutFeedbackSchema.safeParse({ actualDistanceM: -1 }).success).toBe(false);
    expect(workoutFeedbackSchema.safeParse({ actualDistanceM: 1_000_001 }).success).toBe(false);
  });

  it("lists every effort value once", () => {
    expect(EFFORT_VALUES).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
});

describe("parseFeedbackForm", () => {
  it("parses a filled form", () => {
    const parsed = parseFeedbackForm(
      form({
        effort: "8",
        actualDurationMin: "60",
        actualDistanceKm: "12.34",
        pain: "true",
        painLocation: "right calf",
        feedbackNote: " tough ",
      }),
    );
    expect(parsed).toEqual({
      ok: true,
      data: {
        effort: 8,
        actualDurationMin: 60,
        actualDistanceM: 12_340,
        pain: true,
        painLocation: "right calf",
        feedbackNote: "tough",
      },
    });
  });

  it("parses an empty form to EMPTY_FEEDBACK, so feedback can be cleared", () => {
    expect(parseFeedbackForm(form({}))).toEqual({ ok: true, data: EMPTY_FEEDBACK });
    expect(
      parseFeedbackForm(
        form({
          effort: "",
          actualDurationMin: "",
          actualDistanceKm: " ",
          painLocation: "",
          feedbackNote: "  ",
        }),
      ),
    ).toEqual({ ok: true, data: EMPTY_FEEDBACK });
  });

  it("treats an absent switch as pain off and drops the location", () => {
    const parsed = parseFeedbackForm(form({ painLocation: "knee" }));
    expect(parsed).toEqual({ ok: true, data: EMPTY_FEEDBACK });
  });

  it("reads distance in km, with a comma or a dot, to whole metres", () => {
    const km = (v: string) => {
      const parsed = parseFeedbackForm(form({ actualDistanceKm: v }));
      return parsed.ok ? parsed.data.actualDistanceM : parsed.fieldErrors.actualDistanceM;
    };
    expect(km("10")).toBe(10_000);
    expect(km("10,5")).toBe(10_500);
    expect(km("0.0004")).toBe(0);
    expect(km("21.0975")).toBe(21_098);
    expect(km("1000")).toBe(1_000_000);
    expect(km("1000.1")).toMatch(/between 0 and 1000 km/);
    expect(km("-3")).toMatch(/between 0 and 1000 km/);
    expect(km("ten")).toMatch(/between 0 and 1000 km/);
  });

  it("reports the first error per field", () => {
    const parsed = parseFeedbackForm(form({ effort: "12", actualDurationMin: "abc" }));
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.fieldErrors.effort).toMatch(/between 1 and 10/);
    expect(parsed.fieldErrors.actualDurationMin).toMatch(/between 1 and 1440/);
    expect(parsed.fieldErrors.pain).toBeUndefined();
  });
});

describe("hasFeedback / trainingLoad", () => {
  it("is false for empty feedback and true once anything is set", () => {
    expect(hasFeedback(EMPTY_FEEDBACK)).toBe(false);
    expect(hasFeedback({ ...EMPTY_FEEDBACK, effort: 3 })).toBe(true);
    expect(hasFeedback({ ...EMPTY_FEEDBACK, pain: true })).toBe(true);
    expect(hasFeedback({ ...EMPTY_FEEDBACK, feedbackNote: "x" })).toBe(true);
    expect(hasFeedback({ ...EMPTY_FEEDBACK, actualDistanceM: 5000 })).toBe(true);
  });

  it("is effort × duration, or null unless both are reported", () => {
    expect(trainingLoad({ effort: 7, actualDurationMin: 45 })).toBe(315);
    expect(trainingLoad({ effort: 7, actualDurationMin: null })).toBeNull();
    expect(trainingLoad({ effort: null, actualDurationMin: 45 })).toBeNull();
  });
});

describe("formatDistanceKm", () => {
  it("shows kilometres with at most two decimals", () => {
    expect(formatDistanceKm(10_000)).toBe("10 km");
    expect(formatDistanceKm(10_543)).toBe("10.54 km");
    expect(formatDistanceKm(21_098)).toBe("21.1 km");
    expect(formatDistanceKm(0)).toBe("0 km");
    expect(formatKm(5_250)).toBe("5.25");
  });
});
