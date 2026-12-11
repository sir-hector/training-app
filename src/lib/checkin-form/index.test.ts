import { describe, expect, it } from "vitest";
import { CHECKIN_SCALES, SCALE_LABELS, hasAnyValue, parseCheckinForm } from "./index";

describe("parseCheckinForm", () => {
  it("parses a full check-in, coercing form strings", () => {
    const r = parseCheckinForm({
      date: "2026-10-21",
      weightKg: "72.5",
      sleep: "4",
      energy: "3",
      soreness: "2",
    });
    expect(r).toEqual({
      ok: true,
      data: { date: "2026-10-21", values: { weightKg: 72.5, sleep: 4, energy: 3, soreness: 2 } },
    });
  });

  it("treats blank and missing fields as not recorded", () => {
    const r = parseCheckinForm({ date: "2026-10-21", weightKg: "  ", sleep: "", energy: "5" });
    expect(r.ok && r.data.values).toEqual({
      weightKg: null,
      sleep: null,
      energy: 5,
      soreness: null,
    });
  });

  it("rounds weight to one decimal", () => {
    const r = parseCheckinForm({ date: "2026-10-21", weightKg: "70.04" });
    expect(r.ok && r.data.values.weightKg).toBe(70);
    const up = parseCheckinForm({ date: "2026-10-21", weightKg: "70.06" });
    expect(up.ok && up.data.values.weightKg).toBe(70.1);
  });

  it("requires at least one value", () => {
    const r = parseCheckinForm({ date: "2026-10-21", weightKg: "", sleep: "", energy: "" });
    expect(r).toMatchObject({
      ok: false,
      error: { status: "error", fieldErrors: { form: "Record at least one value." } },
    });
  });

  it("rejects weight outside 20–400 kg and non-numbers", () => {
    for (const weightKg of ["19.9", "400.1", "abc", "-5"]) {
      const r = parseCheckinForm({ date: "2026-10-21", weightKg, sleep: "3" });
      expect(r.ok, weightKg).toBe(false);
      expect(!r.ok && r.error.fieldErrors?.weightKg, weightKg).toBeTruthy();
    }
    expect(parseCheckinForm({ date: "2026-10-21", weightKg: "20" }).ok).toBe(true);
    expect(parseCheckinForm({ date: "2026-10-21", weightKg: "400" }).ok).toBe(true);
  });

  it("rejects scale values outside 1–5 or fractional", () => {
    for (const bad of ["0", "6", "2.5", "x"]) {
      const r = parseCheckinForm({ date: "2026-10-21", sleep: bad, energy: bad, soreness: bad });
      expect(r.ok, bad).toBe(false);
      expect(!r.ok && Object.keys(r.error.fieldErrors ?? {}).sort(), bad).toEqual([
        "energy",
        "sleep",
        "soreness",
      ]);
    }
  });

  it("rejects a malformed date", () => {
    const r = parseCheckinForm({ date: "21/10/2026", sleep: "3" });
    expect(r).toMatchObject({ ok: false, error: { fieldErrors: { date: "Invalid date" } } });
    expect(parseCheckinForm({ date: undefined, sleep: "3" }).ok).toBe(false);
  });
});

describe("scales", () => {
  it("has five labels per scale, in the ticket's order", () => {
    for (const key of CHECKIN_SCALES) expect(SCALE_LABELS[key]).toHaveLength(5);
    expect(SCALE_LABELS.sleep[0]).toBe("Poor");
    expect(SCALE_LABELS.sleep[4]).toBe("Great");
    expect(SCALE_LABELS.energy[0]).toBe("Drained");
    expect(SCALE_LABELS.soreness[0]).toBe("None");
    expect(SCALE_LABELS.soreness[4]).toBe("Very sore");
  });

  it("hasAnyValue", () => {
    expect(hasAnyValue({ weightKg: null, sleep: null, energy: null, soreness: null })).toBe(false);
    expect(hasAnyValue({ weightKg: 70, sleep: null, energy: null, soreness: null })).toBe(true);
    expect(hasAnyValue({ weightKg: null, sleep: null, energy: null, soreness: 1 })).toBe(true);
  });
});
