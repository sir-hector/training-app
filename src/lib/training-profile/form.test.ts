import { describe, expect, it } from "vitest";
import {
  draftFromProfile,
  formatDuration,
  parseDuration,
  parseNumber,
  profileInput,
  validateProfile,
  validateSection,
  type ProfileDraft,
} from "./form";

function filledDraft(): ProfileDraft {
  const draft = draftFromProfile(null);
  draft.goal = { kind: "race", eventId: "", target: " sub-4h " };
  draft.current = {
    experience: "advanced",
    weeklyKm: "42,5",
    resultDistance: "marathon",
    resultTime: "3:59:30",
    longestRunKm: "30",
    lifts: [
      { name: "Deadlift", kg: "140", reps: "3" },
      { name: "", kg: "", reps: "" },
    ],
    limitations: "",
  };
  draft.availability.days[1] = { selected: true, maxMinutes: "60" };
  draft.availability.days[6] = { selected: true, maxMinutes: "" };
  draft.availability.sessions = { run: 2, bike: 0, strength: 0, mobility: 0 };
  draft.availability.equipment = "none";
  return draft;
}

describe("parseNumber", () => {
  it("reads dots and commas, blanks as null, junk as NaN", () => {
    expect(parseNumber("12.5")).toBe(12.5);
    expect(parseNumber(" 12,5 ")).toBe(12.5);
    expect(parseNumber("")).toBeNull();
    expect(parseNumber("12km")).toBeNaN();
    expect(parseNumber("-3")).toBeNaN();
  });
});

describe("parseDuration / formatDuration", () => {
  it("reads h:mm:ss and mm:ss", () => {
    expect(parseDuration("3:59:30")).toBe(14370);
    expect(parseDuration("25:30")).toBe(1530);
    expect(parseDuration("")).toBeNull();
    expect(parseDuration("25")).toBeNaN();
    expect(parseDuration("25:60")).toBeNaN();
    expect(parseDuration("1:60:00")).toBeNaN();
  });

  it("formats back the same way", () => {
    expect(formatDuration(14370)).toBe("3:59:30");
    expect(formatDuration(1530)).toBe("25:30");
    expect(formatDuration(3600)).toBe("1:00:00");
  });
});

describe("draft → profile", () => {
  it("turns a filled questionnaire into a valid profile", () => {
    const result = validateProfile(profileInput(filledDraft()));
    expect(result).toEqual({
      ok: true,
      profile: {
        goal: { kind: "race", eventId: null, target: "sub-4h" },
        current: {
          experience: "advanced",
          running: {
            weeklyKm: 42.5,
            recentResult: { distance: "marathon", timeSeconds: 14370 },
            longestRunKm: 30,
          },
          // The blank lift row is dropped.
          lifts: [{ name: "Deadlift", kg: 140, reps: 3 }],
          limitations: null,
        },
        availability: {
          days: [
            { weekday: 1, maxMinutes: 60 },
            { weekday: 6, maxMinutes: null },
          ],
          sessions: { run: 2, bike: 0, strength: 0, mobility: 0 },
          twoPerDay: false,
          equipment: "none",
        },
      },
    });
  });

  it("round-trips a saved profile through the draft", () => {
    const result = validateProfile(profileInput(filledDraft()));
    if (!result.ok) throw new Error("expected a valid profile");
    const again = validateProfile(profileInput(draftFromProfile(result.profile)));
    expect(again).toEqual(result);
  });

  it("drops the event link when the goal isn't a race", () => {
    const draft = filledDraft();
    draft.goal = {
      kind: "strength",
      eventId: "6f1c2b1e-8c1a-4a57-9a3e-0e6f5a8b9c10",
      target: "",
    };
    const result = validateProfile(profileInput(draft));
    expect(result.ok && result.profile.goal).toEqual({
      kind: "strength",
      eventId: null,
      target: null,
    });
  });
});

describe("validateSection", () => {
  it("reports unanswered choices on an empty questionnaire, keyed from the root", () => {
    const draft = draftFromProfile(null);
    expect(validateSection(draft, "goal")).toEqual({ "goal.kind": "Pick a goal" });
    expect(validateSection(draft, "current")).toEqual({
      "current.experience": "Pick your experience",
    });
    expect(validateSection(draft, "availability")).toEqual({
      "availability.days": "Pick at least one day",
      "availability.equipment": "Pick your equipment",
    });
  });

  it("asks for the other half of a recent result, and checks typed numbers", () => {
    const draft = filledDraft();
    draft.current.resultDistance = "";
    draft.current.resultTime = "4h";
    draft.current.weeklyKm = "lots";
    draft.current.lifts = [{ name: "Squat", kg: "", reps: "5" }];
    expect(validateSection(draft, "current")).toEqual({
      "current.running.weeklyKm": "Weekly km must be 0–500",
      "current.running.recentResult.distance": "Pick the distance",
      "current.running.recentResult.timeSeconds": "Enter the time as h:mm:ss or mm:ss",
      "current.lifts.0.kg": "Weight must be 0–500 kg",
    });
  });

  it("is happy with a filled step", () => {
    const draft = filledDraft();
    expect(validateSection(draft, "goal")).toEqual({});
    expect(validateSection(draft, "current")).toEqual({});
    expect(validateSection(draft, "availability")).toEqual({});
  });
});
