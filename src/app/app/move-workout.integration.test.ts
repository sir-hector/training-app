/**
 * `moveWorkout`, the server action behind dragging a workout card to another
 * day, called directly with `auth()` mocked to the signed-in user. It follows
 * the date rule of ADR 0001 (whoever may edit a workout may move it), and a
 * move changes the date and nothing else. Users (throwaway, deleted after):
 *
 * - T: trainer of S
 * - S: student of T
 * - X: bystander, coaches nobody and is coached by nobody
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, inArray, or } from "drizzle-orm";
import { db } from "@/db";
import { coachingRelationships, users, workoutComments, workouts } from "@/db/schema";
import { calendarComments, resolveCalendar } from "@/lib/calendar";
import { workoutsRepo } from "@/lib/workouts-repo";

const session = vi.hoisted(() => ({ userId: null as string | null }));

vi.mock("@/auth", () => ({
  auth: async () => (session.userId ? { user: { id: session.userId } } : null),
}));
// No request to revalidate in a test; the action's result is what's checked.
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { moveWorkout } = await import("./actions");

const run = crypto.randomUUID().slice(0, 8);
const T = `test-move-t-${run}`;
const S = `test-move-s-${run}`;
const X = `test-move-x-${run}`;
const all = [T, S, X];

const FROM = "2040-05-13";
const TO = "2040-05-15";

beforeAll(async () => {
  await db.insert(users).values([
    { id: T, email: `${T}@test.invalid`, name: "Trainer T" },
    { id: S, email: `${S}@test.invalid`, name: "Student S" },
    { id: X, email: `${X}@test.invalid`, name: "Bystander X" },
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
  await db.delete(workouts).where(inArray(workouts.userId, all));
  await db.insert(coachingRelationships).values({ trainerId: T, studentId: S });
});

/** A workout on `owner`'s calendar on FROM, added by `createdBy`. */
function workoutOn(owner: string, createdBy: string = owner) {
  return workoutsRepo.create(owner, { createdBy, date: FROM, type: "run", notes: "easy 8k" });
}

async function dateOf(id: string) {
  const [row] = await db.select({ date: workouts.date }).from(workouts).where(eq(workouts.id, id));
  return row?.date ?? null;
}

describe("moveWorkout", () => {
  it("owner: moves their own workout", async () => {
    const w = await workoutOn(S);
    session.userId = S;
    const result = await moveWorkout(w.id, TO);
    expect(result).toMatchObject({ ok: true, workout: { id: w.id, date: TO } });
    expect(await dateOf(w.id)).toBe(TO);
  });

  it("owner: also moves an assigned workout their trainer added", async () => {
    const w = await workoutOn(S, T);
    session.userId = S;
    expect((await moveWorkout(w.id, TO)).ok).toBe(true);
    expect(await dateOf(w.id)).toBe(TO);
  });

  it("trainer: moves an assigned workout they added to the student's calendar", async () => {
    const w = await workoutOn(S, T);
    session.userId = T;
    expect(await moveWorkout(w.id, TO, S)).toMatchObject({ ok: true, workout: { date: TO } });
    expect(await dateOf(w.id)).toBe(TO);
  });

  it("trainer: can't move the student's own workout, even with its exact id", async () => {
    const w = await workoutOn(S);
    session.userId = T;
    expect(await moveWorkout(w.id, TO, S)).toEqual({ ok: false, message: "Workout not found." });
    expect(await dateOf(w.id)).toBe(FROM);
  });

  it("trainer: can't move it once the coaching relationship has ended", async () => {
    const w = await workoutOn(S, T);
    await db.delete(coachingRelationships).where(eq(coachingRelationships.studentId, S));
    session.userId = T;
    expect(await moveWorkout(w.id, TO, S)).toEqual({ ok: false, message: "Workout not found." });
    expect(await dateOf(w.id)).toBe(FROM);
  });

  it("someone else's workout: rejected, whichever calendar the request names", async () => {
    const w = await workoutOn(S);
    session.userId = X;
    // Naming the owner: X isn't S's trainer, so no calendar resolves.
    expect((await moveWorkout(w.id, TO, S)).ok).toBe(false);
    // Naming nobody: X's own calendar, where that id matches no row.
    expect((await moveWorkout(w.id, TO)).ok).toBe(false);
    // The student can't reach their trainer's calendar either.
    const trainers = await workoutOn(T);
    session.userId = S;
    expect((await moveWorkout(trainers.id, TO, T)).ok).toBe(false);
    expect((await moveWorkout(trainers.id, TO)).ok).toBe(false);
    expect(await dateOf(w.id)).toBe(FROM);
    expect(await dateOf(trainers.id)).toBe(FROM);
  });

  it("signed out: rejected", async () => {
    const w = await workoutOn(S);
    expect(await moveWorkout(w.id, TO)).toEqual({ ok: false, message: "You must be signed in." });
    expect(await dateOf(w.id)).toBe(FROM);
  });

  it("an invalid date or id from the client is rejected before any write", async () => {
    const w = await workoutOn(S);
    session.userId = S;
    for (const date of ["2040-02-30", "2040-5-15", "", "2040-05-15'; --"]) {
      expect(await moveWorkout(w.id, date)).toEqual({ ok: false, message: "Invalid request." });
    }
    expect(await moveWorkout("not-a-uuid", TO)).toEqual({ ok: false, message: "Invalid request." });
    expect(await dateOf(w.id)).toBe(FROM);
  });

  it("keeps everything but the date: type, notes, done state, feedback, comments", async () => {
    const w = await workoutOn(S, T);
    await workoutsRepo.setDone(S, w.id, true);
    await workoutsRepo.setFeedback(S, w.id, {
      effort: 7,
      actualDurationMin: 45,
      actualDistanceM: 8000,
      pain: true,
      painLocation: "left knee",
      feedbackNote: "felt good",
    });
    const studentScope = await resolveCalendar(S, S);
    const trainerScope = await resolveCalendar(T, S);
    await calendarComments.post(studentScope!, w.id, "Done!");
    await calendarComments.post(trainerScope!, w.id, "Nice work");
    const [before] = await db.select().from(workouts).where(eq(workouts.id, w.id));

    session.userId = S;
    expect((await moveWorkout(w.id, TO)).ok).toBe(true);

    const [after] = await db.select().from(workouts).where(eq(workouts.id, w.id));
    expect(after).toEqual({ ...before, date: TO, updatedAt: after.updatedAt });
    expect(after).toMatchObject({ done: true, effort: 7, pain: true, createdBy: T });
    const comments = await db
      .select({ body: workoutComments.body })
      .from(workoutComments)
      .where(eq(workoutComments.workoutId, w.id));
    expect(comments.map((c) => c.body).sort()).toEqual(["Done!", "Nice work"]);
  });
});
