import { describe, expect, it } from "vitest";
import { lastDaysRange, rollingAverage, seriesOf, trend, type Point } from "./index";

const p = (date: string, value: number): Point => ({ date, value });

describe("lastDaysRange", () => {
  it("covers exactly N weeks of days ending today", () => {
    expect(lastDaysRange("2026-10-21", 8)).toEqual({ from: "2026-08-27", to: "2026-10-21" });
    expect(lastDaysRange("2026-10-21", 1)).toEqual({ from: "2026-10-15", to: "2026-10-21" });
    expect(() => lastDaysRange("2026-10-21", 0)).toThrow(RangeError);
  });
});

describe("seriesOf", () => {
  it("picks one field, skips unrecorded days, sorts ascending", () => {
    const series = seriesOf(
      [
        { date: "2026-10-03", weightKg: 71, sleep: 3, energy: null, soreness: 1 },
        { date: "2026-10-01", weightKg: 70.5, sleep: null, energy: 4, soreness: 2 },
        { date: "2026-10-02", weightKg: null, sleep: 5, energy: 2, soreness: null },
      ],
      "weightKg",
    );
    expect(series).toEqual([p("2026-10-01", 70.5), p("2026-10-03", 71)]);
    expect(
      seriesOf([{ date: "2026-10-02", sleep: 5, energy: 2, soreness: null }], "weightKg"),
    ).toEqual([]);
  });

  it("works on readiness rows without a weight field", () => {
    const series = seriesOf([{ date: "2026-10-02", sleep: 5, energy: 2, soreness: null }], "sleep");
    expect(series).toEqual([p("2026-10-02", 5)]);
  });
});

describe("rollingAverage", () => {
  it("averages over a 7-calendar-day window ending on each point", () => {
    const points = [
      p("2026-10-01", 70),
      p("2026-10-02", 72),
      p("2026-10-07", 74), // window 10-01..10-07: 70, 72, 74
      p("2026-10-08", 76), // window 10-02..10-08: 72, 74, 76
    ];
    expect(rollingAverage(points)).toEqual([
      p("2026-10-01", 70),
      p("2026-10-02", 71),
      p("2026-10-07", 72),
      p("2026-10-08", 74),
    ]);
  });

  it("uses calendar days, so a gap longer than the window resets the average", () => {
    const points = [p("2026-10-01", 60), p("2026-10-20", 80)];
    expect(rollingAverage(points)).toEqual([p("2026-10-01", 60), p("2026-10-20", 80)]);
  });

  it("accepts unsorted input and other window sizes", () => {
    const points = [p("2026-10-03", 3), p("2026-10-01", 1), p("2026-10-02", 2)];
    expect(rollingAverage(points, 2)).toEqual([
      p("2026-10-01", 1),
      p("2026-10-02", 1.5),
      p("2026-10-03", 2.5),
    ]);
    expect(rollingAverage([])).toEqual([]);
    expect(() => rollingAverage(points, 0)).toThrow(RangeError);
  });
});

describe("trend", () => {
  const TO = "2026-10-21"; // recent: 10-15..10-21, previous: 10-08..10-14

  it("is up when the last 7 days average more than the 7 before", () => {
    const t = trend(
      [p("2026-10-08", 2), p("2026-10-14", 3), p("2026-10-15", 4), p("2026-10-21", 4)],
      TO,
    );
    expect(t).toEqual({ direction: "up", recent: 4, previous: 2.5, delta: 1.5 });
  });

  it("is down when it falls", () => {
    const t = trend([p("2026-10-10", 5), p("2026-10-18", 3)], TO);
    expect(t.direction).toBe("down");
    expect(t.delta).toBe(-2);
  });

  it("is flat within ±0.25", () => {
    expect(trend([p("2026-10-10", 3), p("2026-10-18", 3.25)], TO).direction).toBe("flat");
    expect(trend([p("2026-10-10", 3), p("2026-10-18", 2.75)], TO).direction).toBe("flat");
    expect(trend([p("2026-10-10", 3), p("2026-10-18", 3.3)], TO).direction).toBe("up");
  });

  it("has no direction when either window is empty", () => {
    expect(trend([p("2026-10-18", 3)], TO)).toEqual({
      direction: null,
      recent: 3,
      previous: null,
      delta: null,
    });
    expect(trend([p("2026-10-10", 3)], TO).direction).toBeNull();
    expect(trend([], TO).direction).toBeNull();
  });

  it("ignores points outside both windows", () => {
    const t = trend(
      [p("2026-10-01", 1), p("2026-10-07", 1), p("2026-10-10", 3), p("2026-10-18", 3)],
      TO,
    );
    expect(t).toEqual({ direction: "flat", recent: 3, previous: 3, delta: 0 });
  });
});
