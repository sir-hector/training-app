import { describe, expect, it } from "vitest";
import { formatEventDistance, kindTakesDistance } from "./kinds";

describe("formatEventDistance", () => {
  it("shows km without trailing zeros", () => {
    expect(formatEventDistance(42195)).toBe("42.195 km");
    expect(formatEventDistance(21100)).toBe("21.1 km");
    expect(formatEventDistance(10000)).toBe("10 km");
    expect(formatEventDistance(1)).toBe("0.001 km");
  });
});

describe("kindTakesDistance", () => {
  it("only a race", () => {
    expect(kindTakesDistance("race")).toBe(true);
    expect(kindTakesDistance("test")).toBe(false);
    expect(kindTakesDistance("other")).toBe(false);
  });
});
