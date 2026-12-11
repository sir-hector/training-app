import { describe, expect, it } from "vitest";
import { formatDate } from "./index";

describe("formatDate", () => {
  it("formats in the given timezone", () => {
    const late = new Date("2026-12-11T23:30:00Z");
    expect(formatDate(late, "UTC")).toBe("11 Dec 2026");
    expect(formatDate(late, "Europe/Warsaw")).toBe("12 Dec 2026");
  });
});
