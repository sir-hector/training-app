import { describe, expect, it } from "vitest";
import { athleteDisplayName, parseActivity, parseSportType } from "./activity";

describe("parseSportType", () => {
  it("uses sport_type when Strava knows it", () => {
    expect(parseSportType({ sport_type: "TrailRun", type: "Run" })).toBe("TrailRun");
    expect(parseSportType({ sport_type: "MountainBikeRide", type: "Ride" })).toBe(
      "MountainBikeRide",
    );
  });

  it("falls back to the deprecated type", () => {
    expect(parseSportType({ type: "Ride" })).toBe("Ride");
    expect(parseSportType({ sport_type: "HoverboardRace", type: "Swim" })).toBe("Swim");
  });

  it("stores anything unknown as Workout", () => {
    expect(parseSportType({})).toBe("Workout");
    expect(parseSportType({ sport_type: "HoverboardRace" })).toBe("Workout");
    expect(parseSportType({ sport_type: "run" })).toBe("Workout");
    expect(parseSportType({ sport_type: 7, type: null })).toBe("Workout");
  });
});

describe("parseActivity", () => {
  const strava = {
    id: 1360128428,
    name: "Happy Friday",
    distance: 28099.4,
    moving_time: 4207,
    elapsed_time: 4410,
    type: "Ride",
    sport_type: "MountainBikeRide",
    start_date: "2018-02-16T14:52:54Z",
    start_date_local: "2018-02-16T06:52:54Z",
  };

  it("keeps the athlete's local day and rounds distance to metres", () => {
    expect(parseActivity(strava)).toEqual({
      id: strava.id,
      startDateLocal: "2018-02-16",
      sportType: "MountainBikeRide",
      name: "Happy Friday",
      distanceM: 28099,
      movingTimeS: 4207,
      elapsedTimeS: 4410,
    });
  });

  it("treats missing distance and times as zero (strength sessions)", () => {
    const row = parseActivity({
      id: 5,
      sport_type: "WeightTraining",
      start_date_local: "2026-12-01T18:00:00Z",
      name: null,
    });
    expect(row).toMatchObject({ distanceM: 0, movingTimeS: 0, elapsedTimeS: 0, name: "" });
  });

  it("rejects JSON without an id or start date", () => {
    expect(parseActivity(null)).toBeNull();
    expect(parseActivity({ ...strava, id: undefined })).toBeNull();
    expect(parseActivity({ ...strava, id: "12" })).toBeNull();
    expect(parseActivity({ ...strava, start_date_local: "yesterday" })).toBeNull();
  });
});

describe("athleteDisplayName", () => {
  it("joins first and last name", () => {
    expect(athleteDisplayName({ firstname: "Ola", lastname: "Nowak" })).toBe("Ola Nowak");
    expect(athleteDisplayName({ firstname: " Ola ", lastname: "" })).toBe("Ola");
    expect(athleteDisplayName({})).toBe("Strava athlete");
  });
});
