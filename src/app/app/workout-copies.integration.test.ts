/**
 * "Repeat weekly" and "Copy week" through the server actions, against a
 * real Postgres. `auth()` is mocked to the signed-in user and
 * `revalidatePath` to a no-op. Users (throwaway, deleted afterwards):
 *
 * - A: trainer of B
 * - B: student of A
 * - C: bystander, coaches nobody and is coached by nobody
 */
import { randomInt } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { db } from "@/db";
import {
  coachingRelationships,
  stravaActivities,
  users,
  workoutComments,
  workouts,
  type Workout,
} from "@/db/schema";

const session = vi.hoisted(() => ({ userId: null as string | null }));

vi.mock("@/auth", () => ({
  auth: async () => (session.userId ? { user: { id: session.userId } } : null),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { copyWeek, createWorkout, updateWorkout } = await import("./actions");

const run = crypto.randomUUID().slice(0, 8);
const A = `test-copy-a-${run}`;
const B = `test-copy-b-${run}`;
const C = `test-copy-c-${run}`;
const all = [A, B, C];

// A Wednesday, far from other tests' dates.
const DAY = "2041-03-13";
// The Monday–Sunday week around DAY.
const WEEK = "2041-03-11";
const NEXT_WEEK = "2041-03-18";

const STRENGTH = {
  kind: "strength" as const,
  exercises: [
    { name: "Squat", sets: [{ reps: 5, weightKg: 80 }] },
    { name: "Press", sets: [{ reps: 5 }] },
  ],
};
const TICKED = {
  kind: "strength" as const,
  exercises: STRENGTH.exercises.map((e) => ({ ...e, done: true })),
};

beforeAll(async () => {
  await db.insert(users).values([
    { id: A, email: `${A}@test.invalid`, name: "Trainer A" },
    { id: B, email: `${B}@test.invalid`, name: "Student B" },
    { id: C, email: `${C}@test.invalid`, name: "Bystander C" },
  ]);
});

afterAll(async () => {
  await db.delete(users).where(inArray(users.id, all));
});

beforeEach(async () => {
  session.userId = null;
  await db
    .delete(coachingRelationships)
    .where(
      or(
        inArray(coachingRelationships.trainerId, all),
        inArray(coachingRelationships.studentId, all),
      ),
    );
  await db.delete(stravaActivities).where(inArray(stravaActivities.userId, all));
  await db.delete(workouts).where(inArray(workouts.userId, all));
  await db.insert(coachingRelationships).values({ trainerId: A, studentId: B });
});

const signIn = (userId: string) => {
  session.userId = userId;
};

function form(fields: Record<string, string | undefined>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) data.set(key, value);
  }
  return data;
}

const idle = { status: "idle" } as const;

/** Every workout on `userId`'s calendar, by date then creation. */
async function calendarOf(userId: string): Promise<Workout[]> {
  return db
    .select()
    .from(workouts)
    .where(eq(workouts.userId, userId))
    .orderBy(asc(workouts.date), asc(workouts.createdAt));
}

/** A fresh planned workout: never done, no feedback. */
function expectPlanned(w: Workout) {
  expect(w.done).toBe(false);
  expect(w.completedAt).toBeNull();
  expect(w.effort).toBeNull();
  expect(w.actualDurationMin).toBeNull();
  expect(w.actualDistanceM).toBeNull();
  expect(w.pain).toBe(false);
  expect(w.painLocation).toBeNull();
  expect(w.feedbackNote).toBeNull();
}

/** A done strength workout with ticks, feedback, a comment and a Strava link. */
async function seedDoneWorkout(userId: string, createdBy: string, date = DAY): Promise<Workout> {
  const [w] = await db
    .insert(workouts)
    .values({
      userId,
      createdBy,
      date,
      type: "gym",
      notes: "heavy day",
      structure: TICKED,
      done: true,
      completedAt: new Date(),
      effort: 8,
      actualDurationMin: 60,
      actualDistanceM: 1000,
      pain: true,
      painLocation: "knee",
      feedbackNote: "felt strong",
    })
    .returning();
  await db.insert(workoutComments).values({ workoutId: w.id, authorId: userId, body: "nice" });
  await db.insert(stravaActivities).values({
    id: randomInt(4_000_000_001, 6_000_000_000),
    userId,
    startDateLocal: date,
    sportType: "WeightTraining",
    name: "Gym",
    distanceM: 1000,
    movingTimeS: 3600,
    elapsedTimeS: 3600,
    workoutId: w.id,
  });
  return w;
}

async function commentsOn(ids: string[]) {
  if (ids.length === 0) return [];
  return db.select().from(workoutComments).where(inArray(workoutComments.workoutId, ids));
}

async function stravaLinksTo(ids: string[]) {
  if (ids.length === 0) return [];
  return db.select().from(stravaActivities).where(inArray(stravaActivities.workoutId, ids));
}

describe("createWorkout with “Repeat every week until”", () => {
  it("adds the workout and a copy on the same weekday every week, up to the date", async () => {
    signIn(B);
    const result = await createWorkout(
      idle,
      form({
        date: DAY,
        type: "gym",
        notes: "legs",
        structure: JSON.stringify(STRENGTH),
        repeatUntil: "2041-04-05", // a Friday: the last copy is Wed 3 April
      }),
    );
    expect(result).toMatchObject({ status: "success", copies: 3 });

    const rows = await calendarOf(B);
    expect(rows.map((w) => w.date)).toEqual([
      "2041-03-13",
      "2041-03-20",
      "2041-03-27",
      "2041-04-03",
    ]);
    for (const w of rows) {
      expect(w.createdBy).toBe(B);
      expect(w.type).toBe("gym");
      expect(w.notes).toBe("legs");
      expect(w.structure).toEqual(STRENGTH);
      expectPlanned(w);
    }
    if (result.status === "success") expect(rows[0].id).toBe(result.workoutId);
  });

  it("an empty “until” adds just the workout", async () => {
    signIn(B);
    const result = await createWorkout(idle, form({ date: DAY, type: "run", repeatUntil: "" }));
    expect(result.status).toBe("success");
    expect(await calendarOf(B)).toHaveLength(1);
  });

  it("repeats for at most 52 weeks and writes nothing past the limit", async () => {
    signIn(B);
    const tooLong = await createWorkout(
      idle,
      form({ date: DAY, type: "run", repeatUntil: "2042-03-13" }),
    );
    expect(tooLong).toMatchObject({
      status: "error",
      fieldErrors: { repeatUntil: "Repeat for at most 52 weeks." },
    });
    const tooShort = await createWorkout(
      idle,
      form({ date: DAY, type: "run", repeatUntil: "2041-03-19" }),
    );
    expect(tooShort).toMatchObject({
      status: "error",
      fieldErrors: { repeatUntil: expect.any(String) },
    });
    expect(await calendarOf(B)).toHaveLength(0);

    const year = await createWorkout(
      idle,
      form({ date: DAY, type: "run", repeatUntil: "2042-03-12" }),
    );
    expect(year).toMatchObject({ status: "success", copies: 52 });
    expect(await calendarOf(B)).toHaveLength(53);
  });

  it("a trainer's repeated workout and its copies are assigned workouts on the student's calendar", async () => {
    signIn(A);
    const result = await createWorkout(
      idle,
      form({ date: DAY, type: "run", owner: B, repeatUntil: "2041-03-27" }),
    );
    expect(result).toMatchObject({ status: "success", copies: 2 });
    const rows = await calendarOf(B);
    expect(rows).toHaveLength(3);
    expect(rows.every((w) => w.createdBy === A)).toBe(true);
    expect(await calendarOf(A)).toHaveLength(0);
  });

  it("nobody can repeat onto a calendar they don't own or coach", async () => {
    signIn(C);
    const result = await createWorkout(
      idle,
      form({ date: DAY, type: "run", owner: B, repeatUntil: "2041-03-27" }),
    );
    expect(result).toEqual({ status: "error", message: "Calendar not found." });
    expect(await calendarOf(B)).toHaveLength(0);
    expect(await calendarOf(C)).toHaveLength(0);
  });
});

describe("updateWorkout with “Repeat every week until”", () => {
  it("saves the workout and adds planned copies of the saved version: no ticks, feedback, comments or Strava links", async () => {
    signIn(B);
    const done = await seedDoneWorkout(B, B);
    const result = await updateWorkout(
      idle,
      form({
        workoutId: done.id,
        date: DAY,
        type: "gym",
        notes: "heavy day, then mobility",
        structure: JSON.stringify(TICKED),
        repeatUntil: "2041-03-27",
      }),
    );
    expect(result).toMatchObject({ status: "success", workoutId: done.id, copies: 2 });

    const rows = await calendarOf(B);
    expect(rows.map((w) => w.date)).toEqual(["2041-03-13", "2041-03-20", "2041-03-27"]);
    const [original, ...copies] = rows;
    // The original keeps its done state and feedback.
    expect(original.id).toBe(done.id);
    expect(original.done).toBe(true);
    expect(original.effort).toBe(8);
    expect(original.notes).toBe("heavy day, then mobility");
    for (const copy of copies) {
      expect(copy.createdBy).toBe(B);
      expect(copy.notes).toBe("heavy day, then mobility");
      expect(copy.structure).toEqual(STRENGTH);
      expectPlanned(copy);
    }
    const copyIds = copies.map((w) => w.id);
    expect(await commentsOn(copyIds)).toHaveLength(0);
    expect(await stravaLinksTo(copyIds)).toHaveLength(0);
  });

  it("repeats from the new date when the date changes in the same save", async () => {
    signIn(B);
    const [w] = await db
      .insert(workouts)
      .values({ userId: B, createdBy: B, date: DAY, type: "run" })
      .returning();
    await updateWorkout(
      idle,
      form({ workoutId: w.id, date: "2041-03-14", type: "run", repeatUntil: "2041-03-28" }),
    );
    expect((await calendarOf(B)).map((r) => r.date)).toEqual([
      "2041-03-14",
      "2041-03-21",
      "2041-03-28",
    ]);
  });

  it("a trainer can't repeat a workout the student added: nothing is written", async () => {
    const [own] = await db
      .insert(workouts)
      .values({ userId: B, createdBy: B, date: DAY, type: "run", notes: "mine" })
      .returning();
    signIn(A);
    const result = await updateWorkout(
      idle,
      form({
        workoutId: own.id,
        date: DAY,
        type: "tempo",
        owner: B,
        repeatUntil: "2041-04-10",
      }),
    );
    expect(result).toEqual({ status: "error", message: "Workout not found." });
    const rows = await calendarOf(B);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: "run", notes: "mine" });
  });

  it("a trainer repeating a workout they added makes assigned copies", async () => {
    const [assigned] = await db
      .insert(workouts)
      .values({ userId: B, createdBy: A, date: DAY, type: "run" })
      .returning();
    signIn(A);
    const result = await updateWorkout(
      idle,
      form({ workoutId: assigned.id, date: DAY, type: "run", owner: B, repeatUntil: "2041-03-20" }),
    );
    expect(result).toMatchObject({ status: "success", copies: 1 });
    const rows = await calendarOf(B);
    expect(rows).toHaveLength(2);
    expect(rows.every((w) => w.createdBy === A)).toBe(true);
  });

  it("copies are independent: editing one leaves the others and the original unchanged", async () => {
    signIn(B);
    await createWorkout(
      idle,
      form({ date: DAY, type: "run", notes: "easy", repeatUntil: "2041-03-27" }),
    );
    const [first, second, third] = await calendarOf(B);
    await updateWorkout(
      idle,
      form({ workoutId: second.id, date: second.date, type: "tempo", notes: "faster" }),
    );
    const after = await calendarOf(B);
    expect(after.find((w) => w.id === first.id)).toMatchObject({ type: "run", notes: "easy" });
    expect(after.find((w) => w.id === second.id)).toMatchObject({ type: "tempo", notes: "faster" });
    expect(after.find((w) => w.id === third.id)).toMatchObject({ type: "run", notes: "easy" });
  });
});

describe("copyWeek", () => {
  it("copies every workout of the week to each target week, same weekday, as planned workouts", async () => {
    const done = await seedDoneWorkout(B, B, DAY);
    await db.insert(workouts).values([
      { userId: B, createdBy: B, date: WEEK, type: "run", notes: "Monday run" },
      { userId: B, createdBy: B, date: "2041-03-17", type: "long_run" }, // Sunday
      // Outside the source week: not copied.
      { userId: B, createdBy: B, date: "2041-03-10", type: "mobility" },
      { userId: B, createdBy: B, date: NEXT_WEEK, type: "mobility" },
    ]);
    signIn(B);
    const result = await copyWeek(WEEK, NEXT_WEEK, 3);
    expect(result).toEqual({ ok: true, created: 9 });

    const rows = await calendarOf(B);
    const copies = rows.filter((w) => w.date > "2041-03-17" && w.type !== "mobility");
    expect(copies.map((w) => `${w.date} ${w.type}`).sort()).toEqual([
      "2041-03-18 run",
      "2041-03-20 gym",
      "2041-03-24 long_run",
      "2041-03-25 run",
      "2041-03-27 gym",
      "2041-03-31 long_run",
      "2041-04-01 run",
      "2041-04-03 gym",
      "2041-04-07 long_run",
    ]);
    for (const copy of copies) {
      expect(copy.createdBy).toBe(B);
      expectPlanned(copy);
    }
    const gym = copies.filter((w) => w.type === "gym");
    expect(gym.every((w) => w.notes === "heavy day")).toBe(true);
    for (const w of gym) expect(w.structure).toEqual(STRENGTH);
    const copyIds = copies.map((w) => w.id);
    expect(await commentsOn(copyIds)).toHaveLength(0);
    expect(await stravaLinksTo(copyIds)).toHaveLength(0);
    // The source week is untouched.
    const [original] = await db.select().from(workouts).where(eq(workouts.id, done.id));
    expect(original).toMatchObject({ done: true, effort: 8 });
  });

  it("copies to at most 12 weeks, and never onto the week being copied", async () => {
    await db.insert(workouts).values({ userId: B, createdBy: B, date: DAY, type: "run" });
    signIn(B);
    expect(await copyWeek(WEEK, NEXT_WEEK, 13)).toEqual({
      ok: false,
      message: "Copy to 1–12 weeks.",
    });
    expect((await copyWeek(WEEK, NEXT_WEEK, 0)).ok).toBe(false);
    expect((await copyWeek(WEEK, "2041-03-04", 2)).ok).toBe(false); // covers the source week
    expect((await copyWeek("2041-03-12", NEXT_WEEK, 1)).ok).toBe(false); // not a Monday
    expect(await calendarOf(B)).toHaveLength(1);

    expect(await copyWeek(WEEK, NEXT_WEEK, 12)).toEqual({ ok: true, created: 12 });
    const rows = await calendarOf(B);
    expect(rows).toHaveLength(13);
    expect(rows.at(-1)?.date).toBe("2041-06-05");
  });

  it("an empty week copies nothing", async () => {
    signIn(B);
    expect(await copyWeek(WEEK, NEXT_WEEK, 2)).toEqual({
      ok: false,
      message: "There are no workouts in that week.",
    });
  });

  it("a trainer copies every workout of a student's week, as assigned workouts they can edit", async () => {
    await db.insert(workouts).values([
      { userId: B, createdBy: B, date: WEEK, type: "run" },
      { userId: B, createdBy: A, date: DAY, type: "tempo" },
    ]);
    await seedDoneWorkout(B, B, "2041-03-15");
    signIn(A);
    expect(await copyWeek(WEEK, NEXT_WEEK, 1, B)).toEqual({ ok: true, created: 3 });

    const copies = (await calendarOf(B)).filter((w) => w.date >= NEXT_WEEK);
    expect(copies).toHaveLength(3);
    expect(copies.every((w) => w.createdBy === A)).toBe(true);
    copies.forEach(expectPlanned);
    expect(await calendarOf(A)).toHaveLength(0);

    // The copy of the student's own workout is the trainer's to edit.
    const runCopy = copies.find((w) => w.type === "run")!;
    const edited = await updateWorkout(
      idle,
      form({ workoutId: runCopy.id, date: runCopy.date, type: "run", notes: "easy", owner: B }),
    );
    expect(edited).toMatchObject({ status: "success" });
  });

  it("nobody can copy onto a calendar they don't own or coach", async () => {
    await db.insert(workouts).values({ userId: B, createdBy: B, date: DAY, type: "run" });
    signIn(C);
    expect(await copyWeek(WEEK, NEXT_WEEK, 2, B)).toEqual({
      ok: false,
      message: "Calendar not found.",
    });
    // The student can't copy onto their trainer's calendar either.
    signIn(B);
    expect(await copyWeek(WEEK, NEXT_WEEK, 2, A)).toEqual({
      ok: false,
      message: "Calendar not found.",
    });
    // An ended relationship takes the trainer's access away.
    await db
      .update(coachingRelationships)
      .set({ endedAt: new Date() })
      .where(and(eq(coachingRelationships.trainerId, A), eq(coachingRelationships.studentId, B)));
    signIn(A);
    expect(await copyWeek(WEEK, NEXT_WEEK, 2, B)).toEqual({
      ok: false,
      message: "Calendar not found.",
    });
    expect(await calendarOf(B)).toHaveLength(1);
  });

  it("needs a signed-in user", async () => {
    expect(await copyWeek(WEEK, NEXT_WEEK, 1)).toEqual({
      ok: false,
      message: "You must be signed in.",
    });
  });
});
