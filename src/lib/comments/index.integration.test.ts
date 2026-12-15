/**
 * Integration tests for workout comments against a real Postgres: every
 * cell of the permission table, through `resolveCalendar` and
 * `calendarComments` as the app uses them. Users (throwaway, deleted
 * afterwards):
 *
 * - A: trainer of B
 * - B: student of A
 * - C: bystander, coaches nobody and is coached by nobody
 * - D: another trainer, coaches E
 * - E: D's student
 *
 * | Action                     | Trainer (active) | Student (owner) |
 * |----------------------------|------------------|-----------------|
 * | Read comments on a workout | yes              | yes             |
 * | Post a comment             | yes              | yes             |
 * | Delete a comment           | own only         | own only        |
 * | Edit a comment             | no               | no              |
 *
 * Anyone else, an ended relationship, or another trainer's student: not
 * found (no scope), as for the calendar.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, inArray, or } from "drizzle-orm";
import { db } from "@/db";
import { coachingRelationships, users, workoutComments, workouts } from "@/db/schema";
import {
  calendarComments,
  calendarWorkouts,
  resolveCalendar,
  type CalendarScope,
} from "@/lib/calendar";
import { coaching } from "@/lib/coaching";
import { workoutsRepo } from "@/lib/workouts-repo";
import { COMMENT_BODY_MAX_LENGTH, FORMER_USER, commentsRepo } from "./index";

const run = crypto.randomUUID().slice(0, 8);
const A = `test-cmt-a-${run}`;
const B = `test-cmt-b-${run}`;
const C = `test-cmt-c-${run}`;
const D = `test-cmt-d-${run}`;
const E = `test-cmt-e-${run}`;
const all = [A, B, C, D, E];

const DATE = "2040-05-14";
const FROM = "2040-04-28";
const TO = "2040-06-08";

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
  // Comments and reads cascade with the workouts.
  await db.delete(workouts).where(inArray(workouts.userId, all));
  await db.insert(coachingRelationships).values([
    { trainerId: A, studentId: B },
    { trainerId: D, studentId: E },
  ]);
});

/** The resolved scope, which the test expects to exist. */
async function scope(viewer: string, owner: string): Promise<CalendarScope> {
  const s = await resolveCalendar(viewer, owner);
  if (!s) throw new Error(`expected ${viewer} to have access to ${owner}`);
  return s;
}

const trainer = () => scope(A, B);
const student = () => scope(B, B);

/** A workout on `owner`'s calendar, added by `createdBy`. */
async function workoutOf(owner: string, createdBy = owner, date = DATE) {
  return workoutsRepo.create(owner, { createdBy, date, type: "run" });
}

async function commentRow(id: string) {
  const [row] = await db.select().from(workoutComments).where(eq(workoutComments.id, id));
  return row ?? null;
}

describe("trainer (active relationship) on the student's workouts", () => {
  it("reads the thread, including the student's comments", async () => {
    const w = await workoutOf(B);
    await calendarComments.post(await student(), w.id, "felt my knee on rep 3");
    const list = await calendarComments.list(await trainer(), w.id);
    expect(list).toHaveLength(1);
    expect(list![0]).toMatchObject({
      body: "felt my knee on rep 3",
      authorId: B,
      authorName: "Student B",
      mine: false,
    });
  });

  it("posts on a workout they added", async () => {
    const t = await trainer();
    const w = await calendarWorkouts.create(t, { date: DATE, type: "gym" });
    const posted = await calendarComments.post(t, w.id, "drop 5 kg next time");
    expect(posted).toMatchObject({
      workoutId: w.id,
      authorId: A,
      authorName: "Trainer A",
      body: "drop 5 kg next time",
      mine: true,
    });
  });

  it("posts even on a student-created workout they can't edit", async () => {
    const t = await trainer();
    const w = await workoutOf(B);
    expect(calendarWorkouts.canEdit(t, w)).toBe(false);
    expect(await calendarComments.post(t, w.id, "nice pace")).not.toBeNull();
    expect((await calendarComments.list(await student(), w.id))!.map((c) => c.body)).toEqual([
      "nice pace",
    ]);
  });

  it("deletes their own comment", async () => {
    const t = await trainer();
    const w = await workoutOf(B);
    const c = await calendarComments.post(t, w.id, "typo");
    expect(await calendarComments.delete(t, c!.id)).toBe(true);
    expect(await commentRow(c!.id)).toBeNull();
  });

  it("can't delete the student's comment, even with its exact id", async () => {
    const w = await workoutOf(B);
    const c = await calendarComments.post(await student(), w.id, "mine, not yours");
    expect(await calendarComments.delete(await trainer(), c!.id)).toBe(false);
    expect(await commentRow(c!.id)).not.toBeNull();
  });
});

describe("student (owner) on their own workouts", () => {
  it("reads the thread, including the trainer's comments", async () => {
    const w = await workoutOf(B, A);
    await calendarComments.post(await trainer(), w.id, "easy pace please");
    const list = await calendarComments.list(await student(), w.id);
    expect(list).toEqual([
      expect.objectContaining({ authorName: "Trainer A", body: "easy pace please", mine: false }),
    ]);
  });

  it("posts on their own workout and on an assigned one", async () => {
    const s = await student();
    const own = await workoutOf(B);
    const assigned = await workoutOf(B, A);
    expect(await calendarComments.post(s, own.id, "done")).toMatchObject({
      authorId: B,
      mine: true,
    });
    expect(await calendarComments.post(s, assigned.id, "ok coach")).toMatchObject({
      authorId: B,
    });
  });

  it("deletes their own comment", async () => {
    const s = await student();
    const w = await workoutOf(B);
    const c = await calendarComments.post(s, w.id, "oops");
    expect(await calendarComments.delete(s, c!.id)).toBe(true);
    expect(await commentRow(c!.id)).toBeNull();
  });

  it("can't delete the trainer's comment, even on their own calendar", async () => {
    const w = await workoutOf(B);
    const c = await calendarComments.post(await trainer(), w.id, "stays");
    expect(await calendarComments.delete(await student(), c!.id)).toBe(false);
    expect(await commentRow(c!.id)).not.toBeNull();
  });

  it("the thread lists oldest first; an empty thread is [] (not null)", async () => {
    const s = await student();
    const w = await workoutOf(B);
    expect(await calendarComments.list(s, w.id)).toEqual([]);
    await calendarComments.post(s, w.id, "first");
    await calendarComments.post(await trainer(), w.id, "second");
    await calendarComments.post(s, w.id, "third");
    expect((await calendarComments.list(s, w.id))!.map((c) => c.body)).toEqual([
      "first",
      "second",
      "third",
    ]);
  });
});

describe("edit: nobody", () => {
  it("there is no edit operation", () => {
    expect(Object.keys(calendarComments).sort()).toEqual(
      ["delete", "list", "markRead", "post", "summaries"].sort(),
    );
    expect(Object.keys(commentsRepo).sort()).toEqual(
      ["delete", "list", "markRead", "post", "summaries"].sort(),
    );
  });
});

describe("everyone else: not found", () => {
  it("a non-trainer (bystander) gets no scope on the student's calendar", async () => {
    expect(await resolveCalendar(C, B)).toBeNull();
  });

  it("another trainer's student: no scope either way", async () => {
    expect(await resolveCalendar(D, B)).toBeNull();
    expect(await resolveCalendar(A, E)).toBeNull();
  });

  it("the student has no scope on the trainer's calendar", async () => {
    expect(await resolveCalendar(B, A)).toBeNull();
  });

  it("an ended relationship: the trainer loses access; their comments stay, with their name", async () => {
    const w = await workoutOf(B);
    await calendarComments.post(await trainer(), w.id, "before the end");
    const [rel] = await coaching.studentsOf(A);
    expect(await coaching.endRelationship(A, rel.id)).toBe(true);

    expect(await resolveCalendar(A, B)).toBeNull();
    const list = await calendarComments.list(await student(), w.id);
    expect(list).toEqual([
      expect.objectContaining({ authorId: A, authorName: "Trainer A", body: "before the end" }),
    ]);
  });

  it("a workout id from another calendar matches nothing, for every operation", async () => {
    const t = await trainer();
    const s = await student();
    const elsewhere = await workoutOf(E);
    const theirs = await calendarComments.post(await scope(E, E), elsewhere.id, "E's comment");

    for (const viewer of [t, s]) {
      expect(await calendarComments.list(viewer, elsewhere.id)).toBeNull();
      expect(await calendarComments.post(viewer, elsewhere.id, "sneaky")).toBeNull();
      expect(await calendarComments.markRead(viewer, elsewhere.id)).toBe(false);
      expect(await calendarComments.delete(viewer, theirs!.id)).toBe(false);
    }
    expect((await calendarComments.list(await scope(E, E), elsewhere.id))!).toHaveLength(1);
    expect(await commentRow(theirs!.id)).not.toBeNull();
  });

  it("delete through the wrong calendar's scope matches nothing, even for the author", async () => {
    // A comments on B's workout, then (as their own owner) tries to delete it
    // through their own calendar's scope: the workout isn't on A's calendar.
    const w = await workoutOf(B);
    const c = await calendarComments.post(await trainer(), w.id, "mine");
    expect(await calendarComments.delete(await scope(A, A), c!.id)).toBe(false);
    expect(await commentRow(c!.id)).not.toBeNull();
  });

  it("an unknown workout id is null", async () => {
    expect(await calendarComments.list(await student(), crypto.randomUUID())).toBeNull();
    expect(await calendarComments.post(await student(), crypto.randomUUID(), "x")).toBeNull();
  });
});

describe("authors", () => {
  it('a deleted user\'s comments stay as "Former user"', async () => {
    const ghost = `test-cmt-ghost-${run}`;
    await db.insert(users).values({ id: ghost, email: `${ghost}@test.invalid`, name: "Ghost" });
    try {
      await db.insert(coachingRelationships).values({ trainerId: ghost, studentId: C });
      const w = await workoutOf(C);
      await calendarComments.post(await scope(ghost, C), w.id, "boo");
      await db.delete(users).where(eq(users.id, ghost));

      const list = await calendarComments.list(await scope(C, C), w.id);
      expect(list).toEqual([
        expect.objectContaining({
          authorId: null,
          authorName: FORMER_USER,
          body: "boo",
          mine: false,
        }),
      ]);
      // And it counts as unread for the owner: someone else wrote it.
      expect(await calendarComments.summaries(await scope(C, C), FROM, TO)).toEqual({
        [w.id]: { commentCount: 1, unread: true },
      });
    } finally {
      await db.delete(users).where(eq(users.id, ghost));
    }
  });

  it("the database rejects an empty or too-long body", async () => {
    const w = await workoutOf(B);
    await expect(
      db.insert(workoutComments).values({ workoutId: w.id, authorId: B, body: "" }),
    ).rejects.toThrow();
    await expect(
      db
        .insert(workoutComments)
        .values({ workoutId: w.id, authorId: B, body: "a".repeat(COMMENT_BODY_MAX_LENGTH + 1) }),
    ).rejects.toThrow();
  });

  it("comments go with their workout", async () => {
    const w = await workoutOf(B);
    const c = await calendarComments.post(await student(), w.id, "gone soon");
    expect(await calendarWorkouts.delete(await student(), w.id)).toBe(true);
    expect(await commentRow(c!.id)).toBeNull();
  });
});

describe("month summaries: counts and unread flags", () => {
  it("are correct for both viewers through a conversation", async () => {
    const t = await trainer();
    const s = await student();
    const w1 = await workoutOf(B, A);
    const w2 = await workoutOf(B, B, "2040-05-20");
    await workoutOf(B, B, "2040-05-21"); // no comments: absent from the map
    const outside = await workoutOf(B, B, "2040-07-01");
    await calendarComments.post(s, outside.id, "outside the range");

    // Nothing yet.
    expect(await calendarComments.summaries(s, FROM, TO)).toEqual({});

    // The trainer comments on w1: unread for the student, not for the trainer.
    await calendarComments.post(t, w1.id, "drop 5 kg next time");
    expect(await calendarComments.summaries(s, FROM, TO)).toEqual({
      [w1.id]: { commentCount: 1, unread: true },
    });
    expect(await calendarComments.summaries(t, FROM, TO)).toEqual({
      [w1.id]: { commentCount: 1, unread: false },
    });

    // The student opens it and replies: read for the student, the reply unread for the trainer.
    expect(await calendarComments.markRead(s, w1.id)).toBe(true);
    expect((await calendarComments.summaries(s, FROM, TO))[w1.id]).toEqual({
      commentCount: 1,
      unread: false,
    });
    await calendarComments.post(s, w1.id, "will do");
    expect((await calendarComments.summaries(s, FROM, TO))[w1.id]).toEqual({
      commentCount: 2,
      unread: false,
    });
    expect((await calendarComments.summaries(t, FROM, TO))[w1.id]).toEqual({
      commentCount: 2,
      unread: true,
    });

    // The student's own note on w2: never unread for them, unread for the trainer.
    await calendarComments.post(s, w2.id, "legs heavy");
    expect(await calendarComments.summaries(s, FROM, TO)).toEqual({
      [w1.id]: { commentCount: 2, unread: false },
      [w2.id]: { commentCount: 1, unread: false },
    });
    expect(await calendarComments.summaries(t, FROM, TO)).toEqual({
      [w1.id]: { commentCount: 2, unread: true },
      [w2.id]: { commentCount: 1, unread: true },
    });

    // The trainer reads w1 only; reading twice is fine.
    expect(await calendarComments.markRead(t, w1.id)).toBe(true);
    expect(await calendarComments.markRead(t, w1.id)).toBe(true);
    expect(await calendarComments.summaries(t, FROM, TO)).toEqual({
      [w1.id]: { commentCount: 2, unread: false },
      [w2.id]: { commentCount: 1, unread: true },
    });

    // A newer comment after the read is unread again.
    await calendarComments.post(s, w1.id, "one more thing");
    expect((await calendarComments.summaries(t, FROM, TO))[w1.id]).toEqual({
      commentCount: 3,
      unread: true,
    });
  });

  it("only cover the scope's calendar", async () => {
    const e = await workoutOf(E);
    await calendarComments.post(await scope(E, E), e.id, "E only");
    expect(await calendarComments.summaries(await student(), FROM, TO)).toEqual({});
    expect(await calendarComments.summaries(await trainer(), FROM, TO)).toEqual({});
  });

  it("are one query for the whole month, however many workouts have comments", async () => {
    const s = await student();
    const ids: string[] = [];
    for (const day of ["2040-05-01", "2040-05-02", "2040-05-03", "2040-05-04"]) {
      const w = await workoutOf(B, B, day);
      await calendarComments.post(s, w.id, `on ${day}`);
      ids.push(w.id);
    }
    const select = vi.spyOn(db, "select");
    try {
      const summaries = await calendarComments.summaries(s, FROM, TO);
      expect(Object.keys(summaries).sort()).toEqual([...ids].sort());
      expect(select).toHaveBeenCalledTimes(1);
    } finally {
      select.mockRestore();
    }
  });
});
