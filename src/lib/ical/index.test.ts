import { describe, expect, it } from "vitest";
import type { Workout } from "@/db/schema";
import {
  eventDescription,
  eventSummary,
  escapeText,
  foldLine,
  icsDateTime,
  workoutCalendar,
  workoutDescription,
  workoutSummary,
  writeCalendar,
  type FeedCalendarEvent,
  type FeedWorkout,
} from "./index";

const octets = (s: string) => new TextEncoder().encode(s).length;

/** Undo folding (RFC 5545 §3.1): drop every CRLF followed by one space. */
const unfold = (s: string) => s.replace(/\r\n /g, "");

function workout(overrides: Partial<FeedWorkout> = {}): FeedWorkout {
  return {
    id: "11111111-2222-3333-4444-555555555555",
    userId: "owner",
    createdBy: "owner",
    date: "2026-12-15",
    type: "run",
    notes: null,
    structure: null,
    done: false,
    updatedAt: new Date("2026-12-14T08:30:05.123Z"),
    ...overrides,
  };
}

describe("escapeText", () => {
  it("escapes backslash, semicolon, comma and every kind of newline", () => {
    expect(escapeText("a\\b;c,d")).toBe("a\\\\b\\;c\\,d");
    expect(escapeText("one\ntwo\r\nthree\rfour")).toBe("one\\ntwo\\nthree\\nfour");
  });

  it("escapes a backslash before it could pair with an escaped character", () => {
    expect(escapeText("\\n")).toBe("\\\\n");
    expect(escapeText("\\,")).toBe("\\\\\\,");
  });

  it("leaves colons and plain text alone", () => {
    expect(escapeText("Tempo: 3×10 min")).toBe("Tempo: 3×10 min");
  });
});

describe("foldLine", () => {
  it("leaves a line of exactly 75 octets alone", () => {
    const line = "x".repeat(75);
    expect(foldLine(line)).toBe(line);
  });

  it("folds ASCII at 75 octets, continuation lines starting with a space", () => {
    const line = `SUMMARY:${"a".repeat(200)}`;
    const folded = foldLine(line);
    const parts = folded.split("\r\n");
    expect(parts.length).toBeGreaterThan(2);
    expect(octets(parts[0])).toBe(75);
    for (const part of parts.slice(1)) {
      expect(part.startsWith(" ")).toBe(true);
      expect(octets(part)).toBeLessThanOrEqual(75);
    }
    expect(unfold(folded)).toBe(line);
  });

  it("folds a long multibyte line on code point boundaries", () => {
    // 2-, 3- and 4-byte characters, so a naive byte cut would land mid-character.
    const line = `DESCRIPTION:${"żółć ✓ 🏃 ".repeat(20)}`;
    const folded = foldLine(line);
    const parts = folded.split("\r\n");
    expect(parts.length).toBeGreaterThan(3);
    for (const [i, part] of parts.entries()) {
      expect(octets(part)).toBeLessThanOrEqual(75);
      if (i > 0) expect(part.startsWith(" ")).toBe(true);
      // Each physical line is valid UTF-8 on its own: no lone surrogates, no
      // replacement characters after a round trip through bytes.
      expect(new TextDecoder("utf-8", { fatal: true }).decode(new TextEncoder().encode(part))).toBe(
        part,
      );
      expect(part).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    }
    expect(unfold(folded)).toBe(line);
  });
});

describe("writeCalendar", () => {
  it("wraps events in a VCALENDAR with CRLF line endings throughout", () => {
    const ics = writeCalendar("Training", []);
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(ics).toContain("PRODID:");
  });

  it("writes an all-day event: DATE start, exclusive DATE end the next day", () => {
    const ics = writeCalendar("Training", [
      { uid: "a@h", date: "2026-06-10", stamp: new Date(0), summary: "Run" },
    ]);
    expect(ics).toContain("DTSTART;VALUE=DATE:20260610\r\n");
    expect(ics).toContain("DTEND;VALUE=DATE:20260611\r\n");
  });

  it("ends events on the last day of a month in the next month", () => {
    const ics = writeCalendar("Training", [
      { uid: "a@h", date: "2026-01-31", stamp: new Date(0), summary: "Run" },
      { uid: "b@h", date: "2028-02-28", stamp: new Date(0), summary: "Run" },
      { uid: "c@h", date: "2027-02-28", stamp: new Date(0), summary: "Run" },
    ]);
    expect(ics).toContain("DTSTART;VALUE=DATE:20260131\r\nDTEND;VALUE=DATE:20260201\r\n");
    // 2028 is a leap year.
    expect(ics).toContain("DTSTART;VALUE=DATE:20280228\r\nDTEND;VALUE=DATE:20280229\r\n");
    expect(ics).toContain("DTSTART;VALUE=DATE:20270228\r\nDTEND;VALUE=DATE:20270301\r\n");
  });

  it("ends an event on New Year's Eve in the next year", () => {
    const ics = writeCalendar("Training", [
      { uid: "a@h", date: "2026-12-31", stamp: new Date(0), summary: "Run" },
    ]);
    expect(ics).toContain("DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101\r\n");
  });

  it("writes DTSTAMP in UTC without milliseconds", () => {
    expect(icsDateTime(new Date("2026-12-14T08:30:05.123Z"))).toBe("20261214T083005Z");
  });
});

describe("workout events", () => {
  it("labels a workout by its type", () => {
    expect(workoutSummary(workout({ type: "long_run" }), null)).toBe("Long run");
  });

  it("prefixes ✓ when the workout is done", () => {
    expect(workoutSummary(workout({ done: true }), null)).toBe("✓ Run");
  });

  it("names the trainer on an assigned workout", () => {
    const assigned = workout({ createdBy: "trainer" });
    expect(workoutSummary(assigned, "Marek")).toBe("Run (from Marek)");
    expect(workoutSummary({ ...assigned, done: true }, "Marek")).toBe("✓ Run (from Marek)");
    expect(workoutSummary(assigned, null)).toBe("Run (from your trainer)");
  });

  it("treats a workout whose creator is gone as the owner's own", () => {
    expect(workoutSummary(workout({ createdBy: null }), "Marek")).toBe("Run");
  });

  it("describes the workout structure, then the notes", () => {
    const description = workoutDescription(
      workout({
        type: "gym",
        notes: "Felt strong",
        structure: {
          kind: "strength",
          exercises: [
            {
              name: "Squat",
              sets: [
                { reps: 5, weightKg: 80 },
                { reps: 5, weightKg: 80 },
              ],
            },
            { name: "Plank", sets: [{ reps: 3 }] },
          ],
        },
      }),
    );
    expect(description).toBe("2 ex · 3 sets\nSquat: 2 × 5 @ 80 kg\nPlank: 1 × 3\n\nFelt strong");
    expect(
      workoutDescription(
        workout({ structure: { kind: "intervals", repeats: [{ count: 6, distanceM: 800 }] } }),
      ),
    ).toBe("6×800m");
    expect(workoutDescription(workout({ notes: "Easy" }))).toBe("Easy");
    expect(workoutDescription(workout())).toBeNull();
  });

  it("builds a feed with one event per workout, UID from id and host", () => {
    const ics = workoutCalendar(
      [
        workout({ notes: "Hills; then flat, easy" }),
        workout({ id: "w2", date: "2026-12-16", createdBy: "trainer", done: true }),
      ],
      { host: "training.example", creators: { trainer: "Marek" } },
    );
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics).toContain("UID:11111111-2222-3333-4444-555555555555@training.example\r\n");
    expect(ics).toContain("UID:w2@training.example\r\n");
    expect(ics).toContain("DTSTAMP:20261214T083005Z\r\n");
    expect(ics).toContain("SUMMARY:✓ Run (from Marek)\r\n");
    expect(ics).toContain("DESCRIPTION:Hills\\; then flat\\, easy\r\n");
    expect(ics).toContain("X-WR-CALNAME:Training\r\n");
  });

  it("never writes workout feedback, even when handed a whole row", () => {
    const row: Workout = {
      ...workout({ done: true, notes: "Plan notes" }),
      completedAt: new Date("2026-12-15T18:00:00Z"),
      effort: 9,
      actualDurationMin: 137,
      actualDistanceM: 54_321,
      pain: true,
      painLocation: "SECRET-PAIN-LEFT-KNEE",
      feedbackNote: "SECRET-FEEDBACK-NOTE",
      createdAt: new Date("2026-12-01T00:00:00Z"),
    };
    const ics = unfold(workoutCalendar([row], { host: "h", creators: {} }));
    expect(ics).toContain("Plan notes");
    expect(ics).not.toContain("SECRET");
    expect(ics).not.toContain("137");
    expect(ics).not.toContain("54321");
    expect(ics).not.toMatch(/effort|pain/i);
    expect(ics).not.toContain("9/10");
  });
});

describe("events (races, tests)", () => {
  function event(overrides: Partial<FeedCalendarEvent> = {}): FeedCalendarEvent {
    return {
      id: "e1",
      date: "2027-09-26",
      name: "Berlin Marathon",
      kind: "race",
      distanceM: 42195,
      notes: null,
      updatedAt: new Date("2026-12-14T08:30:05Z"),
      ...overrides,
    };
  }

  it("names an event with a flag and describes kind, distance and notes", () => {
    expect(eventSummary(event())).toBe("🏁 Berlin Marathon");
    expect(eventDescription(event())).toBe("Race · 42.195 km");
    expect(
      eventDescription(event({ kind: "test", distanceM: null, notes: " Bring HR strap " })),
    ).toBe("Test\n\nBring HR strap");
  });

  it("writes events as all-day entries beside the workouts, with their own UIDs", () => {
    const ics = unfold(
      workoutCalendar([workout()], {
        host: "training.example",
        creators: {},
        events: [event({ notes: "Goal; sub 3:30" })],
      }),
    );
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics).toContain("UID:event-e1@training.example\r\n");
    expect(ics).toContain("DTSTART;VALUE=DATE:20270926\r\n");
    expect(ics).toContain("DTEND;VALUE=DATE:20270927\r\n");
    expect(ics).toContain("SUMMARY:🏁 Berlin Marathon\r\n");
    expect(ics).toContain("DESCRIPTION:Race · 42.195 km\\n\\nGoal\\; sub 3:30\r\n");
  });
});
