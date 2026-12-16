/**
 * Strava suggestions against a real Postgres: matching reads, "Use this"
 * and "Add as done workout", and that none of it reaches anyone but the
 * owner. Throwaway users, deleted afterwards (everything cascades).
 */
import { randomInt } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { coachingRelationships, stravaActivities, users, workouts } from "@/db/schema";
import { calendarWorkouts, resolveCalendar, type CalendarScope } from "@/lib/calendar";
import { EMPTY_FEEDBACK } from "@/lib/workout-feedback";
import { workoutsRepo } from "@/lib/workouts-repo";
import { EMPTY_STRAVA_CALENDAR, stravaSuggestions } from "./suggestions";

const run = crypto.randomUUID().slice(0, 8);
const student = `test-ss-s-${run}`;
const trainer = `test-ss-t-${run}`;
const other = `test-ss-o-${run}`;
const allUsers = [student, trainer, other];

const DAY = "2026-11-10";
const FROM = "2026-11-01";
const TO = "2026-11-30";
const SECRET = `Secret tempo ${run}`;

const own = (userId: string): CalendarScope => ({
  viewerId: userId,
  ownerId: userId,
  access: "owner",
});
let trainerScope: CalendarScope;

beforeAll(async () => {
  await db
    .insert(users)
    .values(allUsers.map((id) => ({ id, email: `${id}@test.invalid`, name: id })));
  await db.insert(coachingRelationships).values({ trainerId: trainer, studentId: student });
  const scope = await resolveCalendar(trainer, student);
  if (scope?.access !== "trainer") throw new Error("expected a trainer scope");
  trainerScope = scope;
});

afterAll(async () => {
  await db.delete(users).where(inArray(users.id, allUsers));
});

beforeEach(async () => {
  await db.delete(stravaActivities).where(inArray(stravaActivities.userId, allUsers));
  await db.delete(workouts).where(inArray(workouts.userId, allUsers));
});

let activitySeq = randomInt(1_000_000, 1_000_000_000) * 10;

async function addActivity(
  userId: string,
  fields: Partial<typeof stravaActivities.$inferInsert> = {},
): Promise<number> {
  const id = ++activitySeq;
  await db.insert(stravaActivities).values({
    id,
    userId,
    startDateLocal: DAY,
    sportType: "Run",
    name: SECRET,
    distanceM: 10_234,
    movingTimeS: 2_989, // 49.8 min → 50
    elapsedTimeS: 3_100,
    ...fields,
  });
  return id;
}

async function addWorkout(userId: string, type: Workout["type"] = "tempo", date = DAY) {
  return workoutsRepo.create(userId, { createdBy: userId, date, type });
}

type Workout = typeof workouts.$inferSelect;

async function activityRow(id: number) {
  const [row] = await db.select().from(stravaActivities).where(eq(stravaActivities.id, id));
  return row;
}

describe("forRange", () => {
  it("offers matching activities on workouts and the rest as day chips", async () => {
    const tempo = await addWorkout(student, "tempo");
    const gym = await addWorkout(student, "gym");
    const run1 = await addActivity(student);
    const ride = await addActivity(student, { sportType: "Ride", name: "Commute" });
    const lift = await addActivity(student, { sportType: "WeightTraining", distanceM: 0 });
    await addActivity(student, { startDateLocal: "2026-12-01" }); // outside the range
    await addActivity(other); // someone else's

    const result = await stravaSuggestions.forRange(own(student), FROM, TO);
    expect(Object.keys(result.byWorkout).sort()).toEqual([gym.id, tempo.id].sort());
    expect(result.byWorkout[tempo.id].map((a) => a.id)).toEqual([run1]);
    expect(result.byWorkout[tempo.id][0]).toMatchObject({
      name: SECRET,
      distanceM: 10_234,
      movingTimeS: 2_989,
      date: DAY,
      workoutType: "run",
    });
    expect(result.byWorkout[gym.id].map((a) => a.id)).toEqual([lift]);
    expect(result.unmatched).toEqual({
      [DAY]: [expect.objectContaining({ id: ride, name: "Commute", workoutType: "bike" })],
    });
  });

  it("returns nothing through a trainer's scope, even one forged to say owner", async () => {
    await addWorkout(student);
    await addActivity(student);
    await addActivity(student, { sportType: "Swim" });
    expect(await stravaSuggestions.forRange(own(student), FROM, TO)).not.toEqual(
      EMPTY_STRAVA_CALENDAR,
    );

    expect(await stravaSuggestions.forRange(trainerScope, FROM, TO)).toEqual(EMPTY_STRAVA_CALENDAR);
    // Not resolved by `resolveCalendar`: the SQL alone keeps the rows out.
    const forged: CalendarScope = { viewerId: trainer, ownerId: student, access: "owner" };
    expect(await stravaSuggestions.forRange(forged, FROM, TO)).toEqual(EMPTY_STRAVA_CALENDAR);
  });
});

describe("use", () => {
  it("marks the workout done, fills duration and distance and links the activity", async () => {
    const w = await addWorkout(student);
    const a = await addActivity(student);

    const used = await stravaSuggestions.use(own(student), w.id, a);
    expect(used).toMatchObject({
      id: w.id,
      done: true,
      actualDurationMin: 50,
      actualDistanceM: 10_234,
      effort: null,
    });
    expect(used?.completedAt).toBeInstanceOf(Date);
    expect((await activityRow(a)).workoutId).toBe(w.id);
  });

  it("keeps feedback the student already entered", async () => {
    const w = await addWorkout(student);
    await workoutsRepo.setDone(student, w.id, true);
    const before = await workoutsRepo.setFeedback(student, w.id, {
      ...EMPTY_FEEDBACK,
      effort: 7,
      actualDurationMin: 42,
      feedbackNote: "windy",
    });
    const a = await addActivity(student);

    const used = await stravaSuggestions.use(own(student), w.id, a);
    expect(used).toMatchObject({
      done: true,
      effort: 7,
      actualDurationMin: 42, // kept, not the 50 from Strava
      actualDistanceM: 10_234, // was empty, so filled
      feedbackNote: "windy",
    });
    expect(used?.completedAt).toEqual(before?.completedAt);
  });

  it("leaves duration and distance empty when the activity has none", async () => {
    const w = await addWorkout(student, "gym");
    const a = await addActivity(student, {
      sportType: "WeightTraining",
      distanceM: 0,
      movingTimeS: 0,
    });
    expect(await stravaSuggestions.use(own(student), w.id, a)).toMatchObject({
      done: true,
      actualDurationMin: null,
      actualDistanceM: null,
    });
  });

  it("suggests an activity once: used, it is gone from every workout and chip", async () => {
    const am = await addWorkout(student, "run");
    const pm = await addWorkout(student, "interval");
    const a = await addActivity(student);
    const before = await stravaSuggestions.forRange(own(student), FROM, TO);
    expect(before.byWorkout[am.id].map((s) => s.id)).toEqual([a]);
    expect(before.byWorkout[pm.id].map((s) => s.id)).toEqual([a]);

    await stravaSuggestions.use(own(student), am.id, a);
    expect(await stravaSuggestions.forRange(own(student), FROM, TO)).toEqual(EMPTY_STRAVA_CALENDAR);
    // The other workout can't take it any more either.
    expect(await stravaSuggestions.use(own(student), pm.id, a)).toBeNull();
    expect((await activityRow(a)).workoutId).toBe(am.id);
  });

  it("gives a workout one activity: a second one stays a suggestion elsewhere, not here", async () => {
    const w = await addWorkout(student, "run");
    const first = await addActivity(student);
    const second = await addActivity(student, { name: "Cool-down" });
    await stravaSuggestions.use(own(student), w.id, first);

    expect(await stravaSuggestions.use(own(student), w.id, second)).toBeNull();
    expect((await activityRow(second)).workoutId).toBeNull();
    const after = await stravaSuggestions.forRange(own(student), FROM, TO);
    expect(after.byWorkout).toEqual({});
    expect(after.unmatched[DAY].map((s) => s.id)).toEqual([second]);
  });

  it("is a no-op for a trainer, a forged scope, or anyone else's workout or activity", async () => {
    const w = await addWorkout(student);
    const a = await addActivity(student);
    const theirs = await addWorkout(other);
    const theirActivity = await addActivity(other);
    const forged: CalendarScope = { viewerId: trainer, ownerId: student, access: "owner" };

    expect(await stravaSuggestions.use(trainerScope, w.id, a)).toBeNull();
    expect(await stravaSuggestions.use(forged, w.id, a)).toBeNull();
    expect(await stravaSuggestions.use(own(student), theirs.id, a)).toBeNull();
    expect(await stravaSuggestions.use(own(student), w.id, theirActivity)).toBeNull();
    expect(await stravaSuggestions.use(own(other), w.id, theirActivity)).toBeNull();

    expect((await activityRow(a)).workoutId).toBeNull();
    expect((await activityRow(theirActivity)).workoutId).toBeNull();
    expect(await workoutsRepo.findById(student, w.id)).toMatchObject({
      done: false,
      actualDurationMin: null,
      actualDistanceM: null,
    });
    expect(await workoutsRepo.findById(other, theirs.id)).toMatchObject({ done: false });
  });

  it("suggests the activity again once its workout is deleted", async () => {
    const w = await addWorkout(student);
    const a = await addActivity(student);
    await stravaSuggestions.use(own(student), w.id, a);
    await workoutsRepo.delete(student, w.id);
    expect((await activityRow(a)).workoutId).toBeNull();
    const after = await stravaSuggestions.forRange(own(student), FROM, TO);
    expect(after.unmatched[DAY].map((s) => s.id)).toEqual([a]);
  });
});

describe("addAsWorkout", () => {
  const input = {
    date: DAY,
    type: "run" as const,
    feedback: { actualDurationMin: 50, actualDistanceM: 10_234 },
  };

  it("adds a done workout with the feedback and links the activity", async () => {
    const a = await addActivity(student, { sportType: "Swim" });
    const added = await stravaSuggestions.addAsWorkout(own(student), a, input);
    expect(added).toMatchObject({
      userId: student,
      createdBy: student,
      date: DAY,
      type: "run",
      done: true,
      actualDurationMin: 50,
      actualDistanceM: 10_234,
    });
    expect(added?.completedAt).toBeInstanceOf(Date);
    expect((await activityRow(a)).workoutId).toBe(added?.id);
    expect(await stravaSuggestions.forRange(own(student), FROM, TO)).toEqual(EMPTY_STRAVA_CALENDAR);
  });

  it("adds nothing twice, nor for a trainer, a forged scope or another user's activity", async () => {
    const a = await addActivity(student);
    const theirs = await addActivity(other);
    const forged: CalendarScope = { viewerId: trainer, ownerId: student, access: "owner" };

    expect(await stravaSuggestions.addAsWorkout(trainerScope, a, input)).toBeNull();
    expect(await stravaSuggestions.addAsWorkout(forged, a, input)).toBeNull();
    expect(await stravaSuggestions.addAsWorkout(own(student), theirs, input)).toBeNull();
    expect(await workoutsRepo.listByDateRange(student, FROM, TO)).toEqual([]);
    expect(await workoutsRepo.listByDateRange(trainer, FROM, TO)).toEqual([]);

    expect(await stravaSuggestions.addAsWorkout(own(student), a, input)).not.toBeNull();
    expect(await stravaSuggestions.addAsWorkout(own(student), a, input)).toBeNull();
    expect(await workoutsRepo.listByDateRange(student, FROM, TO)).toHaveLength(1);
  });
});

describe("the trainer sees the feedback, never the activity", () => {
  it("shows duration and distance in the student's calendar, with no Strava trace", async () => {
    const w = await addWorkout(student);
    const a = await addActivity(student);
    await stravaSuggestions.use(own(student), w.id, a);

    const seen = await calendarWorkouts.list(trainerScope, FROM, TO);
    expect(seen).toEqual([
      expect.objectContaining({
        id: w.id,
        done: true,
        actualDurationMin: 50,
        actualDistanceM: 10_234,
      }),
    ]);
    const json = JSON.stringify(seen);
    expect(json).not.toContain(SECRET);
    expect(json).not.toContain(String(a));
    expect(json).not.toMatch(/strava/i);
  });
});
