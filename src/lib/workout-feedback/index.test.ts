import { describe, expect, it } from "vitest";
import {
  EFFORT_VALUES,
  EMPTY_FEEDBACK,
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
        pain: true,
        painLocation: " left knee ",
        feedbackNote: "felt heavy",
      }),
    ).toEqual({
      effort: 7,
      actualDurationMin: 45,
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
        form({ effort: "", actualDurationMin: "", painLocation: "", feedbackNote: "  " }),
      ),
    ).toEqual({ ok: true, data: EMPTY_FEEDBACK });
  });

  it("treats an absent switch as pain off and drops the location", () => {
    const parsed = parseFeedbackForm(form({ painLocation: "knee" }));
    expect(parsed).toEqual({ ok: true, data: EMPTY_FEEDBACK });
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
  });

  it("is effort × duration, or null unless both are reported", () => {
    expect(trainingLoad({ effort: 7, actualDurationMin: 45 })).toBe(315);
    expect(trainingLoad({ effort: 7, actualDurationMin: null })).toBeNull();
    expect(trainingLoad({ effort: null, actualDurationMin: 45 })).toBeNull();
  });
});
