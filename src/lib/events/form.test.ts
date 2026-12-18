import { describe, expect, it } from "vitest";
import { parseDistanceKm, parseEventForm } from "./form";

function form(overrides: Partial<Record<string, string | null>> = {}) {
  return {
    date: "2032-09-26",
    name: "Berlin Marathon",
    kind: "race",
    distanceKm: "",
    notes: "",
    ...overrides,
  };
}

describe("parseDistanceKm", () => {
  it("reads km with a dot or a comma, as whole metres", () => {
    expect(parseDistanceKm("42.195")).toBe(42195);
    expect(parseDistanceKm("21,1")).toBe(21100);
    expect(parseDistanceKm(" 10 ")).toBe(10000);
  });

  it("is null when empty and NaN when not a number", () => {
    expect(parseDistanceKm("")).toBeNull();
    expect(parseDistanceKm("ten")).toBeNaN();
    expect(parseDistanceKm("-5")).toBeNaN();
    expect(parseDistanceKm("1e3")).toBeNaN();
  });
});

describe("parseEventForm", () => {
  it("accepts a race with a distance, trims, and empties notes to null", () => {
    expect(parseEventForm(form({ name: "  Berlin Marathon ", distanceKm: "42.195" }))).toEqual({
      ok: true,
      data: {
        date: "2032-09-26",
        name: "Berlin Marathon",
        kind: "race",
        distanceM: 42195,
        notes: null,
      },
    });
  });

  it("a race's distance is optional", () => {
    const parsed = parseEventForm(form());
    expect(parsed.ok && parsed.data.distanceM).toBeNull();
  });

  it("drops the distance for a test or other", () => {
    for (const kind of ["test", "other"]) {
      const parsed = parseEventForm(form({ kind, distanceKm: "5", notes: " bring spikes " }));
      expect(parsed).toEqual({
        ok: true,
        data: {
          date: "2032-09-26",
          name: "Berlin Marathon",
          kind,
          distanceM: null,
          notes: "bring spikes",
        },
      });
    }
  });

  it("rejects a bad distance on a race", () => {
    for (const distanceKm of ["ten", "0", "0.0004", "1000.001"]) {
      const parsed = parseEventForm(form({ distanceKm }));
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.error.fieldErrors?.distanceM).toMatch(/Distance must be/);
    }
    expect(parseEventForm(form({ distanceKm: "1000" })).ok).toBe(true);
  });

  it("requires a name of at most 80 characters", () => {
    const blank = parseEventForm(form({ name: "   " }));
    expect(!blank.ok && blank.error.fieldErrors?.name).toBe("Give the event a name");
    const long = parseEventForm(form({ name: "x".repeat(81) }));
    expect(!long.ok && long.error.fieldErrors?.name).toMatch(/80 characters/);
    expect(parseEventForm(form({ name: "x".repeat(80) })).ok).toBe(true);
  });

  it("requires a real date and a known kind", () => {
    const date = parseEventForm(form({ date: "2032-02-30" }));
    expect(!date.ok && date.error.fieldErrors?.date).toBe("Pick a date");
    const kind = parseEventForm(form({ kind: "party" }));
    expect(!kind.ok && kind.error.fieldErrors?.kind).toBe("Pick a kind");
    const missing = parseEventForm(form({ kind: null }));
    expect(!missing.ok && missing.error.fieldErrors?.kind).toBe("Pick a kind");
  });

  it("caps notes at 2000 characters", () => {
    const parsed = parseEventForm(form({ notes: "x".repeat(2001) }));
    expect(!parsed.ok && parsed.error.fieldErrors?.notes).toBe("Notes are too long");
  });
});
