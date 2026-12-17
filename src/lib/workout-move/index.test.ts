import { describe, expect, it } from "vitest";
import { parseMoveRequest } from "./index";

const ID = "3f1c2b8e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";

describe("parseMoveRequest", () => {
  it("accepts a workout id and a real calendar day", () => {
    expect(parseMoveRequest(ID, "2033-07-15")).toEqual({ workoutId: ID, date: "2033-07-15" });
    expect(parseMoveRequest(ID, "2032-02-29")).toEqual({ workoutId: ID, date: "2032-02-29" });
  });

  it("rejects dates that aren't real days or aren't YYYY-MM-DD", () => {
    for (const date of ["2031-02-29", "2033-13-01", "2033-7-5", "2033-07-15T00:00", "", "today"]) {
      expect(parseMoveRequest(ID, date)).toBeNull();
    }
  });

  it("rejects anything that isn't a string date or a uuid id", () => {
    expect(parseMoveRequest(ID, 20330715)).toBeNull();
    expect(parseMoveRequest(ID, null)).toBeNull();
    expect(parseMoveRequest("not-a-uuid", "2033-07-15")).toBeNull();
    expect(parseMoveRequest(undefined, "2033-07-15")).toBeNull();
  });
});
