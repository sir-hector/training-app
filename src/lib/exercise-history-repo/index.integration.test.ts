/**
 * Exercise history through a calendar scope, against a real Postgres.
 * Users (throwaway, deleted afterwards): A trains B; C is a bystander.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inArray, or } from "drizzle-orm";
import { db } from "@/db";
import { coachingRelationships, users, workouts } from "@/db/schema";
import { resolveCalendar, type CalendarScope } from "@/lib/calendar";
import { coaching } from "@/lib/coaching";
import type { Exercise } from "@/lib/workout-structure";
import { workoutsRepo } from "@/lib/workouts-repo";
import { calendarExerciseHistory } from "./index";

const run = crypto.randomUUID().slice(0, 8);
const A = `test-exh-a-${run}`;
const B = `test-exh-b-${run}`;
const C = `test-exh-c-${run}`;
const all = [A, B, C];

const TODAY = "2040-03-20";

const squat = (weightKg: number, done = true): Exercise => ({
  name: "Back squat",
  sets: [{ reps: 5, weightKg }],
  ...(done && { done: true }),
});

async function strength(userId: string, date: string, ...exercises: Exercise[]) {
  return workoutsRepo.create(userId, {
    createdBy: userId,
    date,
    type: "gym",
    structure: { kind: "strength", exercises },
  });
}

async function scope(viewer: string, owner: string): Promise<CalendarScope> {
  const s = await resolveCalendar(viewer, owner);
  if (!s) throw new Error(`expected ${viewer} to have access to ${owner}`);
  return s;
}

let first: string;
let second: string;
let future: string;

beforeAll(async () => {
  await db.insert(users).values([
    { id: A, email: `${A}@test.invalid`, name: "Trainer A" },
    { id: B, email: `${B}@test.invalid`, name: "Student B" },
    { id: C, email: `${C}@test.invalid`, name: "Bystander C" },
  ]);
  await db.insert(coachingRelationships).values({ trainerId: A, studentId: B });

  first = (await strength(B, "2040-03-01", squat(100))).id;
  // Not ticked: ignored.
  await strength(B, "2040-03-05", squat(200, false));
  second = (await strength(B, "2040-03-08", { ...squat(110), name: "back  SQUAT" })).id;
  // After today: ignored.
  future = (await strength(B, "2040-03-25", squat(150))).id;
  // A run with no structure and C's own lifting.
  await workoutsRepo.create(B, { createdBy: B, date: "2040-03-02", type: "run" });
  await strength(C, "2040-03-01", squat(60));
});

afterAll(async () => {
  await db
    .delete(coachingRelationships)
    .where(
      or(
        inArray(coachingRelationships.trainerId, all),
        inArray(coachingRelationships.studentId, all),
      ),
    );
  await db.delete(workouts).where(inArray(workouts.userId, all));
  await db.delete(users).where(inArray(users.id, all));
});

describe("calendarExerciseHistory", () => {
  it("owner: reads their exercise history with the record", async () => {
    const [h, ...rest] = await calendarExerciseHistory.list(await scope(B, B), TODAY);
    expect(rest).toEqual([]);
    expect(h.key).toBe("back squat");
    expect(h.sessions.map((s) => [s.workoutId, s.records])).toEqual([
      [first, []],
      [second, ["e1rm", "weight"]],
    ]);
    expect(h.bestE1rm).toBe(128.5);
  });

  it("owner: the calendar's records cover only the range", async () => {
    const owner = await scope(B, B);
    expect(await calendarExerciseHistory.records(owner, "2040-03-01", "2040-03-31", TODAY)).toEqual(
      { [second]: ["back  SQUAT"] },
    );
    expect(await calendarExerciseHistory.records(owner, "2040-03-01", "2040-03-07", TODAY)).toEqual(
      {},
    );
    // Nothing in the future is a record yet.
    expect(
      await calendarExerciseHistory.records(owner, "2040-03-21", "2040-03-31", TODAY),
    ).not.toHaveProperty(future);
  });

  it("trainer: reads the student's history and records like the student", async () => {
    const trainer = await scope(A, B);
    expect(trainer.access).toBe("trainer");
    expect(await calendarExerciseHistory.list(trainer, TODAY)).toEqual(
      await calendarExerciseHistory.list(await scope(B, B), TODAY),
    );
    expect(
      await calendarExerciseHistory.records(trainer, "2040-03-01", "2040-03-31", TODAY),
    ).toEqual({ [second]: ["back  SQUAT"] });
  });

  it("bystander: no scope on the student's calendar, and their own shows only theirs", async () => {
    expect(await resolveCalendar(C, B)).toBeNull();
    const own = await calendarExerciseHistory.list(await scope(C, C), TODAY);
    expect(own).toHaveLength(1);
    expect(own[0].sessions.map((s) => s.workoutId)).not.toContain(first);
    expect(own[0].bestE1rm).toBe(70);
  });

  it("an ended relationship ends the trainer's access", async () => {
    const [rel] = await coaching.studentsOf(A);
    expect(await coaching.endRelationship(A, rel.id)).toBe(true);
    expect(await resolveCalendar(A, B)).toBeNull();
  });
});
