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
 * | Apply a plan (adds assigned workouts)   | yes     | yes     |
 * | ... to end on one of the calendar's events | yes  | yes     |
 * | Mark done / tick exercises / feedback   | no      | yes     |
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, inArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { coachingRelationships, events, plans, users, workouts } from "@/db/schema";
import { checkinsRepo } from "@/lib/checkins-repo";
import { coaching } from "@/lib/coaching";
import { eventsRepo } from "@/lib/events";
import { plansRepo } from "@/lib/plans-repo";
import { EMPTY_FEEDBACK } from "@/lib/workout-feedback";
import { workoutsRepo } from "@/lib/workouts-repo";
import {
  calendarCheckins,
  calendarPlans,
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
  await db.delete(plans).where(inArray(plans.userId, all));
  await db.delete(events).where(inArray(events.userId, all));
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

  it("trainer: body weight is masked in the query until the student shares it", async () => {
    await checkinsRepo.upsert(B, DATE, { weightKg: 80, sleep: 4, energy: 3, soreness: 2 });
    try {
      const trainer = await trainerOnB();
      expect(await calendarCheckins.weightVisible(trainer)).toBe(false);
      let [row] = await calendarCheckins.list(trainer, DATE, DATE);
      expect(row).toMatchObject({ userId: B, date: DATE, sleep: 4, energy: 3, soreness: 2 });
      expect(row.weightKg).toBeNull();
      // The repo read itself, not just the wrapper.
      expect((await checkinsRepo.listForTrainer(A, B, DATE, DATE))[0].weightKg).toBeNull();

      const [rel] = await coaching.studentsOf(A);
      expect(await coaching.setShareWeight(B, rel.id, true)).toEqual({ ok: true });
      expect(await calendarCheckins.weightVisible(trainer)).toBe(true);
      [row] = await calendarCheckins.list(trainer, DATE, DATE);
      expect(row.weightKg).toBe(80);
      expect(typeof row.weightKg).toBe("number");

      // The owner always sees it.
      expect((await calendarCheckins.list(await studentB(), DATE, DATE))[0].weightKg).toBe(80);
      expect(await calendarCheckins.weightVisible(await studentB())).toBe(true);
    } finally {
      await checkinsRepo.delete(B, DATE);
    }
  });

  it("trainer: no check-ins at all for someone who isn't the student's active trainer", async () => {
    await checkinsRepo.upsert(B, DATE, { weightKg: 80, sleep: 4, energy: 3, soreness: 2 });
    try {
      expect(await checkinsRepo.listForTrainer(C, B, DATE, DATE)).toEqual([]);
      expect(await checkinsRepo.listForTrainer(D, B, DATE, DATE)).toEqual([]);
      // The trainer's own rows aren't reachable through the student route either.
      expect(await checkinsRepo.listForTrainer(B, A, DATE, DATE)).toEqual([]);
      await db
        .update(coachingRelationships)
        .set({ endedAt: sql`now()`, shareWeight: true })
        .where(eq(coachingRelationships.studentId, B));
      expect(await checkinsRepo.listForTrainer(A, B, DATE, DATE)).toEqual([]);
      expect(await coaching.weightSharedWith(A, B)).toBe(false);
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

describe("apply a plan", () => {
  // The plan's weeks, far from DATE and from the other specs.
  const MONDAY = "2041-06-03";
  const SUNDAY = "2041-06-09";

  /** A 1-week plan of `owner`'s: run on Monday, gym on Thursday. */
  async function planOf(owner: string) {
    const plan = await plansRepo.create(owner, { name: `Plan of ${owner}`, weeks: 1 });
    await plansRepo.addDay(owner, plan.id, { weekIndex: 0, dayOfWeek: 0, type: "run" });
    await plansRepo.addDay(owner, plan.id, { weekIndex: 0, dayOfWeek: 3, type: "gym" });
    return plan;
  }

  const week = (userId: string) => workoutsRepo.listByDateRange(userId, MONDAY, SUNDAY);

  it("trainer: yes, every workout lands on the student's calendar as created by the trainer", async () => {
    const plan = await planOf(A);
    const s = await trainerOnB();
    expect(await calendarPlans.preview(s, plan.id, MONDAY)).toMatchObject({ toAdd: 2, skipped: 0 });
    expect(await calendarPlans.apply(s, plan.id, MONDAY)).toEqual({ created: 2, skipped: 0 });

    const onStudent = await week(B);
    expect(onStudent.map((w) => [w.date, w.type, w.userId, w.createdBy])).toEqual([
      [MONDAY, "run", B, A],
      ["2041-06-06", "gym", B, A],
    ]);
    expect(onStudent.every(isAssigned)).toBe(true);
    // Nothing on the trainer's own calendar.
    expect(await week(A)).toEqual([]);
  });

  it("trainer: duplicates are matched against the student's calendar, not the trainer's", async () => {
    const plan = await planOf(A);
    // The student already has a run that Monday; the trainer has a gym that
    // Thursday, which must not count.
    await workoutsRepo.create(B, { createdBy: B, date: MONDAY, type: "run" });
    await workoutsRepo.create(A, { createdBy: A, date: "2041-06-06", type: "gym" });

    const s = await trainerOnB();
    expect(await calendarPlans.preview(s, plan.id, MONDAY)).toEqual({
      from: MONDAY,
      to: SUNDAY,
      toAdd: 1,
      skipped: 1,
      untouched: 0,
      leftOut: { before: 0, after: 0 },
    });
    expect(await calendarPlans.apply(s, plan.id, MONDAY)).toEqual({ created: 1, skipped: 1 });
    expect((await week(B)).map((w) => [w.date, w.type, w.createdBy])).toEqual([
      [MONDAY, "run", B],
      ["2041-06-06", "gym", A],
    ]);
    expect(await week(A)).toHaveLength(1);
  });

  it("student (owner): yes, on their own calendar, created by themselves", async () => {
    const plan = await planOf(B);
    expect(await calendarPlans.apply(await studentB(), plan.id, MONDAY)).toEqual({
      created: 2,
      skipped: 0,
    });
    const own = await week(B);
    expect(own.map((w) => w.createdBy)).toEqual([B, B]);
    expect(own.some(isAssigned)).toBe(false);
  });

  it("non-student: no scope resolves, so there is nothing to apply with", async () => {
    await planOf(A);
    expect(await resolveCalendar(A, C)).toBeNull();
    expect(await resolveCalendar(A, E)).toBeNull();
    expect(await week(C)).toEqual([]);
    expect(await week(E)).toEqual([]);
  });

  it("ended student: no scope resolves once the relationship ends", async () => {
    await planOf(A);
    const [rel] = await coaching.studentsOf(A);
    expect(await coaching.endRelationship(A, rel.id)).toBe(true);
    expect(await resolveCalendar(A, B)).toBeNull();
    expect(await week(B)).toEqual([]);
  });

  it("another user's plan: null, nothing written, even on a calendar the trainer may plan", async () => {
    const theirs = await planOf(D);
    const s = await trainerOnB();
    expect(await calendarPlans.preview(s, theirs.id, MONDAY)).toBeNull();
    expect(await calendarPlans.apply(s, theirs.id, MONDAY)).toBeNull();
    expect(await week(B)).toEqual([]);
    expect(await week(A)).toEqual([]);
    // Nor can the student apply their trainer's plan to themselves.
    const mine = await planOf(A);
    expect(await calendarPlans.apply(await studentB(), mine.id, MONDAY)).toBeNull();
    expect(await week(B)).toEqual([]);
  });

  it("crafted target id: an unknown or unrelated id resolves nothing, so nothing is written anywhere", async () => {
    await planOf(A);
    expect(await resolveCalendar(A, `nobody-${run}`)).toBeNull();
    expect(await resolveCalendar(A, "00000000-0000-4000-8000-000000000000")).toBeNull();
    // Even a forged scope only reaches the calendar named in it.
    const plan = await planOf(C);
    const forged: CalendarScope = { viewerId: C, ownerId: C, access: "owner" };
    await calendarPlans.apply(forged, plan.id, MONDAY);
    expect(await week(B)).toEqual([]);
    expect(await week(A)).toEqual([]);
  });
});

describe("apply a plan to end on an event", () => {
  // Wednesday; its week starts Monday 2041-08-05.
  const TODAY = "2041-08-07";
  // A race on Thursday 2041-09-12, in the week of Monday 2041-09-09.
  const RACE_DAY = "2041-09-12";

  type Day = [weekIndex: number, dayOfWeek: number, type: "run" | "tempo" | "gym" | "long_run"];
  async function planWith(owner: string, weeks: number, days: Day[]) {
    const plan = await plansRepo.create(owner, { name: `Race plan of ${owner}`, weeks });
    for (const [weekIndex, dayOfWeek, type] of days) {
      await plansRepo.addDay(owner, plan.id, { weekIndex, dayOfWeek, type });
    }
    return plan;
  }
  /** 3 weeks; the last workout, on the Sunday of race week, falls after the race. */
  const threeWeeks = (owner: string) =>
    planWith(owner, 3, [
      [0, 0, "run"],
      [1, 2, "tempo"],
      [2, 0, "run"],
      [2, 3, "gym"],
      [2, 6, "long_run"],
    ]);
  const race = (owner: string, date = RACE_DAY) =>
    eventsRepo.create(owner, { date, name: "Race", kind: "race", distanceM: null, notes: null });
  const raceBlock = async (userId: string) =>
    (await workoutsRepo.listByDateRange(userId, "2041-07-01", "2041-09-30")).map((w) => [
      w.date,
      w.type,
      w.createdBy,
    ]);

  it("owner: the plan's last week is the race week, and workouts after race day are left out", async () => {
    const plan = await threeWeeks(B);
    const event = await race(B);
    const s = await studentB();

    expect(
      await calendarPlans.previewForEvent(s, plan.id, event.id, { today: TODAY }),
    ).toMatchObject({
      status: "ready",
      weeks: 3,
      placement: { startMonday: "2041-08-26", from: "2041-08-26", to: RACE_DAY, weeksShort: 0 },
      preview: {
        from: "2041-08-26",
        to: RACE_DAY,
        toAdd: 4,
        skipped: 0,
        untouched: 0,
        leftOut: { before: 0, after: 1 },
      },
    });
    expect(await raceBlock(B)).toEqual([]);

    const applied = await calendarPlans.applyForEvent(s, plan.id, event.id, { today: TODAY });
    expect(applied).toMatchObject({ status: "applied", result: { created: 4, skipped: 0 } });
    expect(await raceBlock(B)).toEqual([
      ["2041-08-26", "run", B],
      ["2041-09-04", "tempo", B],
      ["2041-09-09", "run", B],
      [RACE_DAY, "gym", B],
    ]);
  });

  it("trainer: lands on the student's calendar as assigned workouts, skipping ones already there", async () => {
    const plan = await threeWeeks(A);
    const event = await race(B);
    await workoutsRepo.create(B, { createdBy: B, date: "2041-09-09", type: "run" });
    const s = await trainerOnB();

    expect(
      await calendarPlans.previewForEvent(s, plan.id, event.id, { today: TODAY }),
    ).toMatchObject({
      status: "ready",
      preview: { toAdd: 3, skipped: 1, leftOut: { before: 0, after: 1 } },
    });
    expect(await calendarPlans.applyForEvent(s, plan.id, event.id, { today: TODAY })).toMatchObject(
      { status: "applied", result: { created: 3, skipped: 1 } },
    );
    expect(await raceBlock(B)).toEqual([
      ["2041-08-26", "run", A],
      ["2041-09-04", "tempo", A],
      ["2041-09-09", "run", B],
      [RACE_DAY, "gym", A],
    ]);
    // The student's event is read, never changed, and nothing reached the trainer.
    expect(await eventsRepo.find(B, event.id)).toEqual(event);
    expect(await raceBlock(A)).toEqual([]);
  });

  it("trainer: can't pick another user's event, their own included; nothing is written", async () => {
    const plan = await threeWeeks(A);
    const s = await trainerOnB();
    for (const owner of [C, E, A]) {
      const event = await race(owner);
      expect(
        await calendarPlans.previewForEvent(s, plan.id, event.id, { today: TODAY }),
      ).toBeNull();
      expect(await calendarPlans.applyForEvent(s, plan.id, event.id, { today: TODAY })).toBeNull();
    }
    for (const user of [A, B, C, E]) expect(await raceBlock(user)).toEqual([]);
  });

  it("another user's plan, or a past event: null, nothing written", async () => {
    const theirs = await threeWeeks(D);
    const event = await race(B);
    expect(
      await calendarPlans.applyForEvent(await trainerOnB(), theirs.id, event.id, { today: TODAY }),
    ).toBeNull();
    const mine = await threeWeeks(B);
    const past = await race(B, "2041-08-06");
    expect(
      await calendarPlans.applyForEvent(await studentB(), mine.id, past.id, { today: TODAY }),
    ).toBeNull();
    expect(await raceBlock(B)).toEqual([]);
  });

  it("a plan longer than the time left is refused unless the user starts this Monday instead", async () => {
    // 7 weeks; from this week through race week there are 6.
    const plan = await planWith(B, 7, [
      [0, 0, "run"],
      [1, 0, "run"],
      [6, 0, "run"],
    ]);
    const event = await race(B);
    const s = await studentB();

    expect(
      await calendarPlans.previewForEvent(s, plan.id, event.id, { today: TODAY }),
    ).toMatchObject({
      status: "too-short",
      weeks: 7,
      placement: { startMonday: "2041-07-29", weeksAvailable: 6, weeksShort: 1 },
    });
    expect(await calendarPlans.applyForEvent(s, plan.id, event.id, { today: TODAY })).toMatchObject(
      { status: "too-short" },
    );
    expect(await raceBlock(B)).toEqual([]);

    const confirmed = { today: TODAY, startThisWeek: true };
    expect(await calendarPlans.previewForEvent(s, plan.id, event.id, confirmed)).toMatchObject({
      status: "ready",
      preview: { from: "2041-08-05", to: RACE_DAY, toAdd: 2, leftOut: { before: 1, after: 0 } },
    });
    expect(await calendarPlans.applyForEvent(s, plan.id, event.id, confirmed)).toMatchObject({
      status: "applied",
      result: { created: 2, skipped: 0 },
    });
    expect(await raceBlock(B)).toEqual([
      ["2041-08-05", "run", B],
      ["2041-09-09", "run", B],
    ]);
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

  it("trainer: no — an attempt to overwrite the student's feedback changes nothing", async () => {
    const w = await onB(A);
    await workoutsRepo.setDone(B, w.id, true);
    await workoutsRepo.setFeedback(B, w.id, {
      effort: 7,
      actualDurationMin: 45,
      actualDistanceM: 8_000,
      pain: true,
      painLocation: "left knee",
      feedbackNote: "felt heavy",
    });
    const before = await rowOf(w.id);
    expect(
      await workoutsRepo.setFeedback(A, w.id, {
        effort: 1,
        actualDurationMin: 5,
        actualDistanceM: 1,
        pain: false,
        painLocation: null,
        feedbackNote: "trainer wrote this",
      }),
    ).toBeNull();
    expect(await rowOf(w.id)).toEqual(before);
    // The trainer still reads it, read-only, on the student's calendar.
    const [seen] = await calendarWorkouts.list(await trainerOnB(), DATE, DATE);
    expect(seen).toMatchObject({ effort: 7, actualDurationMin: 45, painLocation: "left knee" });
  });

  it("trainer: no — calendarWorkouts offers no way to do it at all", () => {
    // Every method takes only date, type, notes and structure (`move` only the
    // date); none can set done or feedback. Add a method here only if that
    // stays true.
    const keys = Object.keys(calendarWorkouts).sort();
    expect(keys).toEqual([
      "canEdit",
      "copyWeek",
      "create",
      "createRepeated",
      "delete",
      "list",
      "move",
      "update",
      "updateAndRepeat",
    ]);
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
