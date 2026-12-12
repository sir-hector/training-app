/**
 * Integration tests for the permission table of ADR 0001, one test per
 * cell, against a real Postgres. Users (all throwaway, deleted afterwards):
 *
 * - A: trainer of B
 * - B: student of A
 * - C: bystander, coaches nobody and is coached by nobody
 * - D: another trainer, coaches E
 * - E: D's student
 *
 * The table (trainer acts on the student's calendar; student on their own):
 *
 * | Action                                  | Trainer | Student |
 * |-----------------------------------------|---------|---------|
 * | See calendar, workouts, stats           | yes     | yes     |
 * | Add workouts                            | yes     | yes     |
 * | Edit/delete workouts the trainer added  | yes     | yes     |
 * | Edit/delete workouts the student added  | no      | yes     |
 * | Mark done / tick exercises / feedback   | no      | yes     |
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, inArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { coachingRelationships, users, workouts } from "@/db/schema";
import { checkinsRepo } from "@/lib/checkins-repo";
import { coaching } from "@/lib/coaching";
import { EMPTY_FEEDBACK } from "@/lib/workout-feedback";
import { workoutsRepo } from "@/lib/workouts-repo";
import {
  calendarWorkouts,
  creatorsOf,
  isAssigned,
  resolveCalendar,
  type CalendarScope,
} from "./index";

const run = crypto.randomUUID().slice(0, 8);
const A = `test-cal-a-${run}`;
const B = `test-cal-b-${run}`;
const C = `test-cal-c-${run}`;
const D = `test-cal-d-${run}`;
const E = `test-cal-e-${run}`;
const all = [A, B, C, D, E];

const DATE = "2040-03-10";
const STRENGTH = {
  kind: "strength" as const,
  exercises: [
    { name: "Squat", sets: [{ reps: 5 }] },
    { name: "Press", sets: [{ reps: 5 }] },
  ],
};

beforeAll(async () => {
  await db.insert(users).values([
    { id: A, email: `${A}@test.invalid`, name: "Trainer A" },
    { id: B, email: `${B}@test.invalid`, name: "Student B" },
    { id: C, email: `${C}@test.invalid`, name: "Bystander C" },
    { id: D, email: `${D}@test.invalid`, name: "Trainer D" },
    { id: E, email: `${E}@test.invalid`, name: "Student E" },
  ]);
});

afterAll(async () => {
  await db.delete(users).where(inArray(users.id, all));
});

beforeEach(async () => {
  await db
    .delete(coachingRelationships)
    .where(
      or(
        inArray(coachingRelationships.trainerId, all),
        inArray(coachingRelationships.studentId, all),
      ),
    );
  await db.delete(workouts).where(inArray(workouts.userId, all));
  await db.insert(coachingRelationships).values([
    { trainerId: A, studentId: B },
    { trainerId: D, studentId: E },
  ]);
});

/** The resolved scope, which the tests expect to exist. */
async function scope(viewer: string, owner: string): Promise<CalendarScope> {
  const s = await resolveCalendar(viewer, owner);
  if (!s) throw new Error(`expected ${viewer} to have access to ${owner}`);
  return s;
}

const trainerOnB = () => scope(A, B);
const studentB = () => scope(B, B);

/** A workout on B's calendar added by `createdBy`. */
async function onB(createdBy: string, structure?: typeof STRENGTH) {
  return workoutsRepo.create(B, { createdBy, date: DATE, type: "gym", structure });
}

async function rowOf(id: string) {
  const [row] = await db.select().from(workouts).where(eq(workouts.id, id));
  return row ?? null;
}

describe("resolveCalendar", () => {
  it("owner: a user resolves their own calendar", async () => {
    expect(await resolveCalendar(B, B)).toEqual({ viewerId: B, ownerId: B, access: "owner" });
  });

  it("trainer: an active relationship resolves the student's calendar", async () => {
    expect(await resolveCalendar(A, B)).toEqual({ viewerId: A, ownerId: B, access: "trainer" });
  });

  it("the relationship is one-way: the student has no access to the trainer's calendar", async () => {
    expect(await resolveCalendar(B, A)).toBeNull();
  });

  it("bystander: no relationship, no access (null, not 'forbidden')", async () => {
    expect(await resolveCalendar(C, B)).toBeNull();
    expect(await resolveCalendar(B, C)).toBeNull();
  });

  it("another trainer's student: D has no access to B, A has no access to E", async () => {
    expect(await resolveCalendar(D, B)).toBeNull();
    expect(await resolveCalendar(A, E)).toBeNull();
  });

  it("ended relationship: access ends immediately, assigned workouts stay marked", async () => {
    const assigned = await calendarWorkouts.create(await trainerOnB(), { date: DATE, type: "run" });
    const [rel] = await coaching.studentsOf(A);
    expect(await coaching.endRelationship(A, rel.id)).toBe(true);

    expect(await resolveCalendar(A, B)).toBeNull();
    const row = await rowOf(assigned.id);
    expect(row?.userId).toBe(B);
    expect(row?.createdBy).toBe(A);
    expect(isAssigned(row!)).toBe(true);
    // The student keeps full control of it.
    expect(
      (await calendarWorkouts.update(await studentB(), assigned.id, { notes: "keep" }))?.notes,
    ).toBe("keep");
  });

  it("an unknown owner id is null too", async () => {
    expect(await resolveCalendar(A, `nobody-${run}`)).toBeNull();
  });
});

describe("see calendar, workouts, stats", () => {
  it("trainer: yes, sees every workout on the student's calendar", async () => {
    const byStudent = await onB(B);
    const byTrainer = await onB(A);
    const seen = await calendarWorkouts.list(await trainerOnB(), DATE, DATE);
    expect(seen.map((w) => w.id).sort()).toEqual([byStudent.id, byTrainer.id].sort());
  });

  it("student: yes, sees every workout including assigned ones", async () => {
    const byStudent = await onB(B);
    const byTrainer = await onB(A);
    const seen = await calendarWorkouts.list(await studentB(), DATE, DATE);
    expect(seen.map((w) => w.id).sort()).toEqual([byStudent.id, byTrainer.id].sort());
    expect(seen.map(isAssigned).sort()).toEqual([false, true]);
  });

  it("trainer: the student's check-ins are read without body weight", async () => {
    await checkinsRepo.upsert(B, DATE, { weightKg: 80, sleep: 4, energy: 3, soreness: 2 });
    try {
      const [row] = await checkinsRepo.listReadinessByDateRange(B, DATE, DATE);
      expect(row).toMatchObject({ userId: B, date: DATE, sleep: 4, energy: 3, soreness: 2 });
      expect("weightKg" in row).toBe(false);
    } finally {
      await checkinsRepo.delete(B, DATE);
    }
  });

  it("creatorsOf names the trainer on assigned workouts, never the owner", async () => {
    const byStudent = await onB(B);
    const byTrainer = await onB(A);
    expect(await creatorsOf([byStudent, byTrainer])).toEqual({ [A]: "Trainer A" });
    expect(await creatorsOf([byStudent])).toEqual({});
  });
});

describe("add workouts", () => {
  it("trainer: yes, on the student's calendar and recorded as created by the trainer", async () => {
    const w = await calendarWorkouts.create(await trainerOnB(), { date: DATE, type: "run" });
    expect(w.userId).toBe(B);
    expect(w.createdBy).toBe(A);
    expect(isAssigned(w)).toBe(true);
    // The trainer's own calendar is untouched.
    expect(await workoutsRepo.listByDateRange(A, DATE, DATE)).toEqual([]);
  });

  it("student: yes, recorded as created by themselves", async () => {
    const w = await calendarWorkouts.create(await studentB(), { date: DATE, type: "run" });
    expect(w.userId).toBe(B);
    expect(w.createdBy).toBe(B);
    expect(isAssigned(w)).toBe(false);
  });
});

describe("edit/delete workouts the trainer added", () => {
  it("trainer: yes", async () => {
    const w = await onB(A);
    const s = await trainerOnB();
    expect(calendarWorkouts.canEdit(s, w)).toBe(true);
    expect((await calendarWorkouts.update(s, w.id, { notes: "harder" }))?.notes).toBe("harder");
    expect(await calendarWorkouts.delete(s, w.id)).toBe(true);
    expect(await rowOf(w.id)).toBeNull();
  });

  it("student: yes, assigned workouts are fully theirs to change", async () => {
    const w = await onB(A);
    const s = await studentB();
    expect(calendarWorkouts.canEdit(s, w)).toBe(true);
    expect((await calendarWorkouts.update(s, w.id, { type: "bike" }))?.type).toBe("bike");
    expect(await calendarWorkouts.delete(s, w.id)).toBe(true);
    expect(await rowOf(w.id)).toBeNull();
  });
});

describe("edit/delete workouts the student added", () => {
  it("trainer: no, even with the exact id (crafted-id attempt): nothing changes", async () => {
    const w = await onB(B);
    const s = await trainerOnB();
    expect(calendarWorkouts.canEdit(s, w)).toBe(false);
    // Exactly what the actions do with a submitted id: null = "not found".
    expect(await calendarWorkouts.update(s, w.id, { notes: "hijacked", type: "run" })).toBeNull();
    expect(await calendarWorkouts.update(s, w.id, {})).toBeNull();
    expect(await calendarWorkouts.delete(s, w.id)).toBe(false);
    const row = await rowOf(w.id);
    expect(row).toMatchObject({ id: w.id, userId: B, createdBy: B, type: "gym", notes: null });
  });

  it("trainer: no, also for workouts a previous trainer added", async () => {
    // D used to coach B and added this; A is the trainer now.
    const w = await onB(D);
    const s = await trainerOnB();
    expect(calendarWorkouts.canEdit(s, w)).toBe(false);
    expect(await calendarWorkouts.update(s, w.id, { notes: "x" })).toBeNull();
    expect(await calendarWorkouts.delete(s, w.id)).toBe(false);
    expect(await rowOf(w.id)).not.toBeNull();
  });

  it("student: yes", async () => {
    const w = await onB(B);
    const s = await studentB();
    expect((await calendarWorkouts.update(s, w.id, { notes: "mine" }))?.notes).toBe("mine");
    expect(await calendarWorkouts.delete(s, w.id)).toBe(true);
    expect(await rowOf(w.id)).toBeNull();
  });
});

describe("mark done / tick exercises / feedback", () => {
  it("trainer: no — the owner-only repo methods take the acting user's own id, so a trainer's id matches nothing", async () => {
    const w = await onB(A, STRENGTH);
    // This is what the actions pass: the signed-in user's id (A), never B's.
    expect(await workoutsRepo.setDone(A, w.id, true)).toBeNull();
    expect(await workoutsRepo.setExerciseDone(A, w.id, 0, true)).toBeNull();
    await workoutsRepo.setDone(B, w.id, true);
    expect(await workoutsRepo.setFeedback(A, w.id, { ...EMPTY_FEEDBACK, effort: 8 })).toBeNull();
    const row = await rowOf(w.id);
    expect(row?.effort).toBeNull();
    expect(row?.structure).toEqual(STRENGTH);
  });

  it("trainer: no — calendarWorkouts offers no way to do it at all", () => {
    const keys = Object.keys(calendarWorkouts).sort();
    expect(keys).toEqual(["canEdit", "create", "delete", "list", "update"]);
  });

  it("student: yes, on assigned workouts too", async () => {
    const w = await onB(A, STRENGTH);
    expect((await workoutsRepo.setExerciseDone(B, w.id, 0, true))?.done).toBe(false);
    expect((await workoutsRepo.setExerciseDone(B, w.id, 1, true))?.done).toBe(true);
    expect(
      (await workoutsRepo.setFeedback(B, w.id, { ...EMPTY_FEEDBACK, effort: 7 }))?.effort,
    ).toBe(7);
    expect((await workoutsRepo.setDone(B, w.id, false))?.done).toBe(false);
  });
});

describe("outsiders can't act even with a forged scope", () => {
  it("a scope is only as good as the owner id it carries: the repo re-scopes every query", async () => {
    // Nobody hands out such a scope, but if one leaked it still can't reach
    // another calendar than the owner named in it.
    const w = await onB(B);
    const forged: CalendarScope = { viewerId: C, ownerId: C, access: "owner" };
    expect(await calendarWorkouts.update(forged, w.id, { notes: "x" })).toBeNull();
    expect(await calendarWorkouts.delete(forged, w.id)).toBe(false);
    expect(await calendarWorkouts.list(forged, DATE, DATE)).toEqual([]);
    expect(await rowOf(w.id)).not.toBeNull();
  });

  it("the database keeps created_by pointing at a real user and nulls it when they go", async () => {
    const tmp = `test-cal-tmp-${run}`;
    await db.insert(users).values({ id: tmp, email: `${tmp}@test.invalid` });
    const w = await onB(tmp);
    await db.delete(users).where(eq(users.id, tmp));
    expect((await rowOf(w.id))?.createdBy).toBeNull();
    await expect(
      db.execute(
        sql`insert into workouts (user_id, created_by, date, type) values (${B}, 'no-such-user', ${DATE}, 'run')`,
      ),
    ).rejects.toThrow();
  });
});
