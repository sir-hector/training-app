/**
 * Integration tests for events against a real Postgres. Users (all
 * throwaway, deleted afterwards; events and relationships cascade):
 *
 * - A: trainer of B
 * - B: student of A, owns the events under test
 * - C: bystander, coaches nobody and is coached by nobody
 * - D: another trainer, coaches E
 * - E: D's student
 *
 * The rule (CONTEXT.md, "Event"):
 *
 * | Action                    | Trainer | Owner |
 * |---------------------------|---------|-------|
 * | See events and countdown  | yes     | yes   |
 * | Add, edit, delete events  | no      | yes   |
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, inArray, or } from "drizzle-orm";
import { db } from "@/db";
import { coachingRelationships, events, users } from "@/db/schema";
import { resolveCalendar, type CalendarScope } from "@/lib/calendar";
import { coaching } from "@/lib/coaching";
import { studentInsights } from "@/lib/student-insights";
import {
  calendarEvents,
  canEditEvents,
  eventsRepo,
  nextEventsOfStudents,
  upcomingEventsOfStudents,
} from "./index";
import type { EventFields } from "./form";

const run = crypto.randomUUID().slice(0, 8);
const A = `test-ev-a-${run}`;
const B = `test-ev-b-${run}`;
const C = `test-ev-c-${run}`;
const D = `test-ev-d-${run}`;
const E = `test-ev-e-${run}`;
const all = [A, B, C, D, E];

const TODAY = "2040-06-15";
const MARATHON: EventFields = {
  date: "2040-09-30",
  name: "Berlin Marathon",
  kind: "race",
  distanceM: 42195,
  notes: "Goal: sub 3:30",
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
  await db.delete(events).where(inArray(events.userId, all));
  await db.insert(coachingRelationships).values([
    { trainerId: A, studentId: B },
    { trainerId: D, studentId: E },
  ]);
});

async function scope(viewer: string, owner: string): Promise<CalendarScope> {
  const s = await resolveCalendar(viewer, owner);
  if (!s) throw new Error(`expected ${viewer} to have access to ${owner}`);
  return s;
}

const ownerB = () => scope(B, B);
const trainerOnB = () => scope(A, B);

async function rowOf(id: string) {
  const [row] = await db.select().from(events).where(eq(events.id, id));
  return row ?? null;
}

describe("owner", () => {
  it("creates, edits and deletes their own events", async () => {
    const s = await ownerB();
    const created = await calendarEvents.create(s, MARATHON);
    expect(created).toMatchObject({ ...MARATHON, userId: B });

    const updated = await calendarEvents.update(s, created!.id, {
      ...MARATHON,
      date: "2040-10-01",
      name: "Berlin Marathon 2040",
      notes: null,
    });
    expect(updated).toMatchObject({
      date: "2040-10-01",
      name: "Berlin Marathon 2040",
      notes: null,
    });
    expect(updated!.updatedAt.getTime()).toBeGreaterThanOrEqual(created!.updatedAt.getTime());

    expect(await calendarEvents.delete(s, created!.id)).toBe(true);
    expect(await rowOf(created!.id)).toBeNull();
    expect(await calendarEvents.delete(s, created!.id)).toBe(false);
  });

  it("lists the month's events, and every upcoming one nearest first", async () => {
    const s = await ownerB();
    const past = await calendarEvents.create(s, { ...MARATHON, date: "2040-06-14", name: "Past" });
    const today = await calendarEvents.create(s, { ...MARATHON, date: TODAY, name: "Today" });
    const later = await calendarEvents.create(s, {
      ...MARATHON,
      date: "2041-01-02",
      name: "Next year",
    });
    const soon = await calendarEvents.create(s, {
      date: "2040-06-20",
      name: "Fitness test",
      kind: "test",
      distanceM: null,
      notes: null,
    });

    expect((await calendarEvents.list(s, "2040-06-01", "2040-06-30")).map((e) => e.id)).toEqual([
      past!.id,
      today!.id,
      soon!.id,
    ]);
    expect((await calendarEvents.upcoming(s, TODAY)).map((e) => e.id)).toEqual([
      today!.id,
      soon!.id,
      later!.id,
    ]);
  });

  it("can't reach another user's event by id", async () => {
    const cEvent = await eventsRepo.create(C, MARATHON);
    const s = await ownerB();
    expect(await calendarEvents.update(s, cEvent.id, { ...MARATHON, name: "Hijacked" })).toBeNull();
    expect(await calendarEvents.delete(s, cEvent.id)).toBe(false);
    expect((await rowOf(cEvent.id))?.name).toBe("Berlin Marathon");
  });

  it("the database keeps a distance to races only", async () => {
    await expect(
      db.insert(events).values({ userId: B, ...MARATHON, kind: "test", distanceM: 5000 }),
    ).rejects.toThrow();
    await expect(
      db.insert(events).values({ userId: B, ...MARATHON, name: "x".repeat(81) }),
    ).rejects.toThrow();
  });
});

describe("trainer", () => {
  it("reads the student's events and countdown list", async () => {
    const created = await calendarEvents.create(await ownerB(), MARATHON);
    const s = await trainerOnB();
    expect(canEditEvents(s)).toBe(false);
    expect((await calendarEvents.list(s, "2040-09-01", "2040-09-30")).map((e) => e.id)).toEqual([
      created!.id,
    ]);
    expect((await calendarEvents.upcoming(s, TODAY)).map((e) => e.id)).toEqual([created!.id]);
  });

  it("can't add, edit or delete the student's events", async () => {
    const created = await calendarEvents.create(await ownerB(), MARATHON);
    const s = await trainerOnB();

    expect(await calendarEvents.create(s, { ...MARATHON, name: "From the trainer" })).toBeNull();
    expect(
      await calendarEvents.update(s, created!.id, { ...MARATHON, name: "Changed" }),
    ).toBeNull();
    expect(await calendarEvents.delete(s, created!.id)).toBe(false);

    const rows = await db.select().from(events).where(eq(events.userId, B));
    expect(rows.map((r) => [r.id, r.name])).toEqual([[created!.id, "Berlin Marathon"]]);
    // Nothing landed on the trainer's own calendar either.
    expect(await eventsRepo.upcoming(A, TODAY)).toEqual([]);
  });

  it("sees each active student's next event only", async () => {
    const b = await ownerB();
    await calendarEvents.create(b, { ...MARATHON, date: "2040-06-01", name: "Already run" });
    const next = await calendarEvents.create(b, { ...MARATHON, date: "2040-07-04", name: "10k" });
    await calendarEvents.create(b, MARATHON);
    await eventsRepo.create(E, { ...MARATHON, date: "2040-06-16", name: "E's race" });

    const nextByStudent = await nextEventsOfStudents(A, [B, E, C], TODAY);
    expect([...nextByStudent.keys()]).toEqual([B]);
    expect(nextByStudent.get(B)).toEqual({
      id: next!.id,
      date: "2040-07-04",
      name: "10k",
      kind: "race",
      distanceM: 42195,
    });

    const [insight] = await studentInsights(A, TODAY);
    expect(insight.nextEvent?.id).toBe(next!.id);
  });

  it("finds one of the student's events, but not another user's, to end a plan on", async () => {
    const theirs = await calendarEvents.create(await ownerB(), MARATHON);
    const bystanders = await eventsRepo.create(C, { ...MARATHON, name: "C's race" });
    const own = await eventsRepo.create(A, { ...MARATHON, name: "Trainer's race" });
    const s = await trainerOnB();
    expect((await calendarEvents.find(s, theirs!.id))?.name).toBe("Berlin Marathon");
    // Through the student's calendar, nobody else's event is found, the
    // trainer's own included.
    expect(await calendarEvents.find(s, bystanders.id)).toBeNull();
    expect(await calendarEvents.find(s, own.id)).toBeNull();
  });

  it("lists every upcoming event of each active student, nearest first", async () => {
    const b = await ownerB();
    await calendarEvents.create(b, { ...MARATHON, date: "2040-06-01", name: "Already run" });
    const tenK = await calendarEvents.create(b, { ...MARATHON, date: "2040-07-04", name: "10k" });
    const marathon = await calendarEvents.create(b, MARATHON);
    await eventsRepo.create(E, { ...MARATHON, date: "2040-06-16", name: "E's race" });
    await eventsRepo.create(C, { ...MARATHON, date: "2040-06-16", name: "C's race" });

    const byStudent = await upcomingEventsOfStudents(A, [B, E, C], TODAY);
    expect([...byStudent.keys()]).toEqual([B]);
    expect(byStudent.get(B)).toEqual([
      { id: tenK!.id, date: "2040-07-04", name: "10k", kind: "race" },
      { id: marathon!.id, date: "2040-09-30", name: "Berlin Marathon", kind: "race" },
    ]);
    expect((await upcomingEventsOfStudents(A, [], TODAY)).size).toBe(0);
  });

  it("loses access when the relationship ends", async () => {
    await calendarEvents.create(await ownerB(), MARATHON);
    const [rel] = await coaching.studentsOf(A);
    expect(await coaching.endRelationship(A, rel.id)).toBe(true);
    expect(await resolveCalendar(A, B)).toBeNull();
    expect((await nextEventsOfStudents(A, [B], TODAY)).size).toBe(0);
    expect((await upcomingEventsOfStudents(A, [B], TODAY)).size).toBe(0);
  });
});

describe("nobody else", () => {
  it("gets no scope on the owner's calendar, so can't read their events", async () => {
    await calendarEvents.create(await ownerB(), MARATHON);
    expect(await resolveCalendar(C, B)).toBeNull();
    expect(await resolveCalendar(D, B)).toBeNull();
    expect(await resolveCalendar(E, B)).toBeNull();
    // The student can't read their trainer's calendar either.
    await eventsRepo.create(A, { ...MARATHON, name: "Trainer's race" });
    expect(await resolveCalendar(B, A)).toBeNull();
    // And another trainer's Students list never has them.
    expect((await nextEventsOfStudents(D, [B], TODAY)).size).toBe(0);
  });

  it("the repo scopes every read to the owner", async () => {
    await calendarEvents.create(await ownerB(), MARATHON);
    expect(await eventsRepo.listByDateRange(C, "2040-01-01", "2040-12-31")).toEqual([]);
    expect(await eventsRepo.upcoming(C, TODAY)).toEqual([]);
    const [theirs] = await eventsRepo.upcoming(B, TODAY);
    expect(await eventsRepo.find(C, theirs.id)).toBeNull();
    expect((await eventsRepo.find(B, theirs.id))?.id).toBe(theirs.id);
  });
});
