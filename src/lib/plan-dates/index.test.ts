import { describe, expect, it } from "vitest";
import {
  addDays,
  assertMonday,
  dayOfWeekOf,
  isIsoDate,
  isMonday,
  monthOf,
  nextMondayOnOrAfter,
  planDateRange,
  planDayDate,
  placeBeforeEvent,
  snapToMonday,
} from "./index";

describe("isIsoDate", () => {
  it("accepts real dates and rejects malformed or rolled-over ones", () => {
    expect(isIsoDate("2032-02-29")).toBe(true); // leap year
    expect(isIsoDate("2031-02-29")).toBe(false);
    expect(isIsoDate("2032-02-30")).toBe(false);
    expect(isIsoDate("2032-13-01")).toBe(false);
    expect(isIsoDate("2032-2-2")).toBe(false);
    expect(isIsoDate("")).toBe(false);
  });
});

describe("dayOfWeekOf / isMonday", () => {
  it("numbers days Monday = 0 … Sunday = 6", () => {
    expect(dayOfWeekOf("2032-02-02")).toBe(0); // Monday
    expect(dayOfWeekOf("2032-02-04")).toBe(2);
    expect(dayOfWeekOf("2032-02-08")).toBe(6); // Sunday
  });

  it("isMonday is false for other days and invalid input", () => {
    expect(isMonday("2032-02-02")).toBe(true);
    expect(isMonday("2032-02-03")).toBe(false);
    expect(isMonday("2032-02-30")).toBe(false);
    expect(isMonday("nope")).toBe(false);
  });

  it("assertMonday throws for non-Mondays", () => {
    expect(() => assertMonday("2032-02-02")).not.toThrow();
    expect(() => assertMonday("2032-02-03")).toThrow(RangeError);
    expect(() => assertMonday("bad")).toThrow(RangeError);
  });
});

describe("snapToMonday / nextMondayOnOrAfter", () => {
  it("snaps to the Monday of the same week", () => {
    expect(snapToMonday("2032-02-02")).toBe("2032-02-02");
    expect(snapToMonday("2032-02-04")).toBe("2032-02-02");
    expect(snapToMonday("2032-02-08")).toBe("2032-02-02"); // Sunday belongs to the week before
  });

  it("snaps across month and year boundaries", () => {
    expect(snapToMonday("2032-03-03")).toBe("2032-03-01");
    expect(snapToMonday("2033-01-01")).toBe("2032-12-27");
  });

  it("nextMondayOnOrAfter keeps a Monday and otherwise moves forward", () => {
    expect(nextMondayOnOrAfter("2032-02-02")).toBe("2032-02-02");
    expect(nextMondayOnOrAfter("2032-02-03")).toBe("2032-02-09");
    expect(nextMondayOnOrAfter("2032-02-08")).toBe("2032-02-09");
    expect(nextMondayOnOrAfter("2032-12-29")).toBe("2033-01-03");
  });
});

describe("planDayDate", () => {
  it("is start + weekIndex * 7 + dayOfWeek", () => {
    expect(planDayDate("2032-02-02", 0, 0)).toBe("2032-02-02");
    expect(planDayDate("2032-02-02", 0, 2)).toBe("2032-02-04");
    expect(planDayDate("2032-02-02", 1, 6)).toBe("2032-02-15");
  });

  it("crosses a leap day, month and year end", () => {
    expect(planDayDate("2032-02-23", 0, 6)).toBe("2032-02-29");
    expect(planDayDate("2032-02-23", 1, 0)).toBe("2032-03-01");
    expect(planDayDate("2032-12-27", 0, 5)).toBe("2033-01-01");
  });

  it("is unaffected by DST changes (last Sunday of March / October)", () => {
    // Europe switches on 2032-03-28 and 2032-10-31; US on 2032-03-14 and 2032-11-07.
    expect(planDayDate("2032-03-22", 1, 0)).toBe("2032-03-29");
    expect(planDayDate("2032-10-25", 1, 0)).toBe("2032-11-01");
    expect(planDayDate("2032-03-08", 25, 6)).toBe(addDays("2032-03-08", 181));
  });

  it("rejects a non-Monday start and out-of-range indices", () => {
    expect(() => planDayDate("2032-02-03", 0, 0)).toThrow(RangeError);
    expect(() => planDayDate("2032-02-02", -1, 0)).toThrow(RangeError);
    expect(() => planDayDate("2032-02-02", 0, 7)).toThrow(RangeError);
    expect(() => planDayDate("2032-02-02", 0.5, 0)).toThrow(RangeError);
  });
});

describe("planDateRange", () => {
  it("covers Monday of week 1 to Sunday of the last week", () => {
    expect(planDateRange("2032-02-02", 1)).toEqual({ from: "2032-02-02", to: "2032-02-08" });
    expect(planDateRange("2032-02-02", 2)).toEqual({ from: "2032-02-02", to: "2032-02-15" });
    expect(planDateRange("2032-12-27", 26)).toEqual({ from: "2032-12-27", to: "2033-06-26" });
  });

  it("rejects bad input", () => {
    expect(() => planDateRange("2032-02-04", 2)).toThrow(RangeError);
    expect(() => planDateRange("2032-02-02", 0)).toThrow(RangeError);
  });
});

describe("monthOf", () => {
  it("returns YYYY-MM", () => {
    expect(monthOf("2032-02-02")).toBe("2032-02");
    expect(() => monthOf("x")).toThrow(RangeError);
  });
});

describe("placeBeforeEvent", () => {
  // 2032-05-03 is a Monday; "today" is the Wednesday of that week.
  const TODAY = "2032-05-05";

  it("ends the plan in the event's week when the event is on a Sunday", () => {
    // Sunday 2032-06-06: its week starts Monday 2032-05-31; 4 weeks back to 2032-05-10.
    expect(placeBeforeEvent("2032-06-06", 4, TODAY)).toEqual({
      startMonday: "2032-05-10",
      from: "2032-05-10",
      to: "2032-06-06",
      weeksAvailable: 5,
      weeksShort: 0,
    });
    // The plan's last day is the event itself: nothing falls after it.
    expect(planDateRange("2032-05-10", 4).to).toBe("2032-06-06");
  });

  it("ends the plan in the event's week when the event is on a Monday, so the rest of that week falls after it", () => {
    const placed = placeBeforeEvent("2032-05-31", 4, TODAY);
    expect(placed).toMatchObject({ startMonday: "2032-05-10", to: "2032-05-31", weeksShort: 0 });
    // The last week's Tuesday–Sunday are after the event.
    expect(planDayDate(placed.startMonday, 3, 0)).toBe("2032-05-31");
    expect(planDayDate(placed.startMonday, 3, 1) > placed.to).toBe(true);
  });

  it("starts this week when the plan exactly fits, counting this week", () => {
    // Event Sunday 2032-05-23: weeks of 05-03, 05-10, 05-17 → 3 weeks available.
    expect(placeBeforeEvent("2032-05-23", 3, TODAY)).toEqual({
      startMonday: "2032-05-03",
      from: "2032-05-03",
      to: "2032-05-23",
      weeksAvailable: 3,
      weeksShort: 0,
    });
  });

  it("reports the weeks it is short when the plan is longer than the time left, and would start this Monday", () => {
    // 12-week plan, event in the 9th week counting this one.
    const placed = placeBeforeEvent("2032-07-01", 12, TODAY);
    expect(placed).toEqual({
      startMonday: "2032-04-12",
      from: "2032-05-03",
      to: "2032-07-01",
      weeksAvailable: 9,
      weeksShort: 3,
    });
  });

  it("handles an event later today and refuses one in the past", () => {
    expect(placeBeforeEvent(TODAY, 1, TODAY)).toMatchObject({
      startMonday: "2032-05-03",
      weeksAvailable: 1,
      weeksShort: 0,
    });
    expect(placeBeforeEvent(TODAY, 2, TODAY).weeksShort).toBe(1);
    expect(() => placeBeforeEvent("2032-05-04", 1, TODAY)).toThrow(RangeError);
    expect(() => placeBeforeEvent("2032-06-06", 0, TODAY)).toThrow(RangeError);
  });

  it("is unaffected by DST changes (dates only, in UTC)", () => {
    // Europe springs forward on Sunday 2033-03-27 and falls back on 2033-10-30.
    expect(placeBeforeEvent("2033-04-03", 3, "2033-03-01")).toMatchObject({
      startMonday: "2033-03-14",
      // Weeks of 02-28, 03-07, 03-14, 03-21 and 03-28.
      weeksAvailable: 5,
    });
    expect(placeBeforeEvent("2033-11-06", 2, "2033-10-26")).toMatchObject({
      startMonday: "2033-10-24",
      from: "2033-10-24",
      weeksAvailable: 2,
      weeksShort: 0,
    });
  });

  it("crosses the year end", () => {
    // Friday 2033-01-07; its week starts Monday 2033-01-03.
    expect(placeBeforeEvent("2033-01-07", 4, "2032-12-01")).toEqual({
      startMonday: "2032-12-13",
      from: "2032-12-13",
      to: "2033-01-07",
      weeksAvailable: 6,
      weeksShort: 0,
    });
    // Seen on 2032-12-29 (week of Monday 12-27), the same plan is 2 weeks short.
    expect(placeBeforeEvent("2033-01-07", 4, "2032-12-29")).toMatchObject({
      from: "2032-12-27",
      weeksAvailable: 2,
      weeksShort: 2,
    });
  });
});
