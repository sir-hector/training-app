import { describe, expect, it } from "vitest";
import { countdownIn, countdownText, daysBetween } from "./countdown";

describe("daysBetween", () => {
  it("counts calendar days, forward and back", () => {
    expect(daysBetween("2027-05-10", "2027-05-10")).toBe(0);
    expect(daysBetween("2027-05-10", "2027-05-11")).toBe(1);
    expect(daysBetween("2027-05-11", "2027-05-10")).toBe(-1);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2); // leap year
  });

  it("rejects anything but YYYY-MM-DD", () => {
    expect(() => daysBetween("2027-5-10", "2027-05-10")).toThrow(RangeError);
  });
});

describe("countdownText", () => {
  const today = "2027-05-10";

  it("on the day: Today", () => {
    expect(countdownText(today, today)).toBe("Today");
  });

  it("the next day: Tomorrow", () => {
    expect(countdownText("2027-05-11", today)).toBe("Tomorrow");
  });

  it("up to 13 days: days to go", () => {
    expect(countdownText("2027-05-12", today)).toBe("2 days to go");
    expect(countdownText("2027-05-23", today)).toBe("13 days to go");
  });

  it("from 14 days: weeks and days to go", () => {
    expect(countdownText("2027-05-24", today)).toBe("2 weeks to go");
    expect(countdownText("2027-05-25", today)).toBe("2 weeks 1 day to go");
    expect(countdownText("2027-05-27", today)).toBe("2 weeks 3 days to go");
    expect(countdownText("2027-06-02", today)).toBe("3 weeks 2 days to go");
  });

  it("past events: Yesterday, days ago, weeks and days ago", () => {
    expect(countdownText("2027-05-09", today)).toBe("Yesterday");
    expect(countdownText("2027-05-07", today)).toBe("3 days ago");
    expect(countdownText("2027-04-27", today)).toBe("13 days ago");
    expect(countdownText("2027-04-26", today)).toBe("2 weeks ago");
    expect(countdownText("2027-04-25", today)).toBe("2 weeks 1 day ago");
  });

  it("across a year end", () => {
    expect(countdownText("2027-01-01", "2026-12-31")).toBe("Tomorrow");
    expect(countdownText("2027-01-02", "2026-12-30")).toBe("3 days to go");
    expect(countdownText("2027-01-13", "2026-12-25")).toBe("2 weeks 5 days to go");
    expect(countdownText("2026-12-31", "2027-01-01")).toBe("Yesterday");
  });

  it("across a DST change: dates, not 24-hour periods", () => {
    // Europe: clocks go forward on 2027-03-28 and back on 2027-10-31.
    expect(countdownText("2027-03-29", "2027-03-27")).toBe("2 days to go");
    expect(countdownText("2027-11-01", "2027-10-30")).toBe("2 days to go");
  });
});

describe("countdownIn (today in the user's time zone)", () => {
  it("counts from the user's date, not the server's UTC date", () => {
    // 23:30 UTC on 31 Dec is already 1 Jan in Warsaw (UTC+1)...
    const now = new Date("2026-12-31T23:30:00Z");
    expect(countdownIn("2027-01-01", "Europe/Warsaw", now)).toBe("Today");
    // ...but still 31 Dec in New York.
    expect(countdownIn("2027-01-01", "America/New_York", now)).toBe("Tomorrow");
    // And far east, already past the year end at noon UTC.
    expect(countdownIn("2027-01-01", "Pacific/Auckland", new Date("2026-12-31T12:00:00Z"))).toBe(
      "Today",
    );
  });

  it("is right just after the spring-forward night (a 23-hour day)", () => {
    // Warsaw springs forward at 01:00 UTC on 2027-03-28. At 00:30 local on
    // the 29th, only 46.5 hours have passed since midnight on the 27th, yet
    // that is two calendar days.
    const now = new Date("2027-03-28T22:30:00Z"); // 2027-03-29 00:30 CEST
    expect(countdownIn("2027-03-29", "Europe/Warsaw", now)).toBe("Today");
    expect(countdownIn("2027-03-27", "Europe/Warsaw", now)).toBe("2 days ago");
    expect(countdownIn("2027-04-12", "Europe/Warsaw", now)).toBe("2 weeks to go");
  });

  it("is right just before midnight after the fall-back night (a 25-hour day)", () => {
    // Warsaw falls back at 01:00 UTC on 2027-10-31. At 23:30 local that
    // day, 24.5 hours have passed since local midnight, still the same date.
    const now = new Date("2027-10-31T22:30:00Z"); // 2027-10-31 23:30 CET
    expect(countdownIn("2027-10-31", "Europe/Warsaw", now)).toBe("Today");
    expect(countdownIn("2027-11-01", "Europe/Warsaw", now)).toBe("Tomorrow");
  });

  it("falls back to UTC for an invalid time zone", () => {
    expect(countdownIn("2027-01-01", "Not/AZone", new Date("2026-12-31T23:30:00Z"))).toBe(
      "Tomorrow",
    );
  });
});
