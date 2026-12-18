/**
 * Integration tests for training profiles against a real Postgres. Users
 * (all throwaway, deleted afterwards; profiles, events and relationships
 * cascade):
 *
 * - A: B's active trainer
 * - B: student of A, owns the profile under test
 * - C: bystander, coaches nobody and is coached by nobody
 * - D: B's former trainer (relationship ended)
 *
 * The rule (CONTEXT.md, "Training profile"):
 *
 * | Action               | Active trainer | Owner |
 * |----------------------|----------------|-------|
 * | See the profile      | yes            | yes   |
 * | Fill in, edit, skip  | no             | yes   |
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, inArray, or } from "drizzle-orm";
import { db } from "@/db";
import { coachingRelationships, events, trainingProfiles, users } from "@/db/schema";
import { resolveCalendar, type CalendarScope } from "@/lib/calendar";
import { calendarTrainingProfile, trainingProfileOf, trainingProfilesRepo } from "./index";
import { trainingProfileSchema, type TrainingProfile } from "./schema";

const run = crypto.randomUUID().slice(0, 8);
const A = `test-tp-a-${run}`;
const B = `test-tp-b-${run}`;
const C = `test-tp-c-${run}`;
const D = `test-tp-d-${run}`;
const all = [A, B, C, D];

const PROFILE: TrainingProfile = trainingProfileSchema.parse({
  goal: { kind: "strength", eventId: null, target: "100 kg squat" },
  current: {
    experience: "intermediate",
    running: null,
    lifts: [{ name: "Squat", kg: 85, reps: 5 }],
    limitations: "Sore shoulder",
  },
  availability: {
    days: [
      { weekday: 0, maxMinutes: 60 },
      { weekday: 3, maxMinutes: 90 },
    ],
    sessions: { run: 0, bike: 0, strength: 2, mobility: 0 },
    twoPerDay: false,
    equipment: "gym",
  },
});

beforeAll(async () => {
  await db.insert(users).values([
    { id: A, email: `${A}@test.invalid`, name: "Trainer A" },
    { id: B, email: `${B}@test.invalid`, name: "Student B" },
    { id: C, email: `${C}@test.invalid`, name: "Bystander C" },
    { id: D, email: `${D}@test.invalid`, name: "Former trainer D" },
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
  await db.delete(trainingProfiles).where(inArray(trainingProfiles.userId, all));
  await db.delete(events).where(inArray(events.userId, all));
  await db.insert(coachingRelationships).values([
    { trainerId: D, studentId: B, endedAt: new Date("2040-01-01T00:00:00Z") },
    { trainerId: A, studentId: B },
  ]);
});

async function scope(viewer: string, owner: string): Promise<CalendarScope> {
  const s = await resolveCalendar(viewer, owner);
  if (!s) throw new Error(`expected ${viewer} to have access to ${owner}`);
  return s;
}

async function rowOf(userId: string) {
  const [row] = await db.select().from(trainingProfiles).where(eq(trainingProfiles.userId, userId));
  return row ?? null;
}

describe("owner", () => {
  it("has no status until they finish or skip the questionnaire", async () => {
    expect(await trainingProfilesRepo.status(B)).toBeNull();
    expect(await trainingProfileOf(B, B)).toBeNull();
  });

  it("skips, then sees the reminder until dismissing it", async () => {
    await trainingProfilesRepo.skip(B);
    expect(await trainingProfilesRepo.status(B)).toEqual({
      completed: false,
      reminderDismissed: false,
    });
    // A skipped questionnaire has nothing to read.
    expect(await trainingProfileOf(B, B)).toBeNull();

    await trainingProfilesRepo.dismissReminder(B);
    expect(await trainingProfilesRepo.status(B)).toEqual({
      completed: false,
      reminderDismissed: true,
    });
    // Skipping again changes nothing.
    await trainingProfilesRepo.skip(B);
    expect((await rowOf(B))?.reminderDismissedAt).not.toBeNull();
  });

  it("fills in, reads and edits their profile, keeping the first completion time", async () => {
    const owner = await scope(B, B);
    expect(await calendarTrainingProfile.save(owner, PROFILE)).toEqual({ ok: true });

    const first = await trainingProfileOf(B, B);
    expect(first).toMatchObject({ profile: PROFILE, goalEvent: null });
    expect(await trainingProfilesRepo.status(B)).toEqual({
      completed: true,
      reminderDismissed: false,
    });

    const edited: TrainingProfile = {
      ...PROFILE,
      goal: { ...PROFILE.goal, target: "120 kg squat" },
    };
    expect(await calendarTrainingProfile.save(owner, edited)).toEqual({ ok: true });
    const second = await trainingProfileOf(B, B);
    expect(second?.profile.goal.target).toBe("120 kg squat");
    expect(second?.completedAt).toEqual(first?.completedAt);
  });

  it("links a race goal to their own event, and loses the link when the event goes", async () => {
    const [event] = await db
      .insert(events)
      .values({ userId: B, date: "2040-09-30", name: "Berlin Marathon", kind: "race" })
      .returning();
    const race: TrainingProfile = {
      ...PROFILE,
      goal: { kind: "race", eventId: event.id, target: "sub-4h" },
    };
    expect(await trainingProfilesRepo.save(B, race)).toEqual({ ok: true });
    expect(await trainingProfileOf(B, B)).toMatchObject({
      profile: { goal: { eventId: event.id } },
      goalEvent: { id: event.id, name: "Berlin Marathon", date: "2040-09-30", distanceM: null },
    });

    await db.delete(events).where(eq(events.id, event.id));
    expect(await trainingProfileOf(B, B)).toMatchObject({
      profile: { goal: { kind: "race", eventId: null, target: "sub-4h" } },
      goalEvent: null,
    });
  });

  it("can't link someone else's event", async () => {
    const [event] = await db
      .insert(events)
      .values({ userId: C, date: "2040-09-30", name: "C's race", kind: "race" })
      .returning();
    const race: TrainingProfile = {
      ...PROFILE,
      goal: { kind: "race", eventId: event.id, target: null },
    };
    expect(await trainingProfilesRepo.save(B, race)).toEqual({
      ok: false,
      reason: "event_not_found",
    });
    expect(await rowOf(B)).toBeNull();
  });

  it("goes with the user", async () => {
    const id = `test-tp-gone-${run}`;
    await db.insert(users).values({ id, email: `${id}@test.invalid` });
    await trainingProfilesRepo.save(id, PROFILE);
    await db.delete(users).where(eq(users.id, id));
    expect(await rowOf(id)).toBeNull();
  });
});

describe("active trainer", () => {
  it("reads the student's profile", async () => {
    await trainingProfilesRepo.save(B, PROFILE);
    expect(await trainingProfileOf(A, B)).toMatchObject({ profile: PROFILE });
  });

  it("can't write it", async () => {
    await trainingProfilesRepo.save(B, PROFILE);
    const trainer = await scope(A, B);
    const changed = { ...PROFILE, goal: { ...PROFILE.goal, target: "trainer's goal" } };
    expect(await calendarTrainingProfile.save(trainer, changed)).toEqual({
      ok: false,
      reason: "not_owner",
    });
    expect((await trainingProfileOf(B, B))?.profile.goal.target).toBe("100 kg squat");
  });

  it("reads nothing while the student hasn't finished the questionnaire", async () => {
    await trainingProfilesRepo.skip(B);
    expect(await trainingProfileOf(A, B)).toBeNull();
  });
});

describe("nobody else", () => {
  it("an ended trainer and a bystander can't read it", async () => {
    await trainingProfilesRepo.save(B, PROFILE);
    expect(await resolveCalendar(D, B)).toBeNull();
    expect(await trainingProfileOf(D, B)).toBeNull();
    expect(await trainingProfileOf(C, B)).toBeNull();
  });

  it("the student can't read their trainer's profile", async () => {
    await trainingProfilesRepo.save(A, PROFILE);
    expect(await trainingProfileOf(B, A)).toBeNull();
  });

  it("the trainer loses access when the coaching ends", async () => {
    await trainingProfilesRepo.save(B, PROFILE);
    expect(await trainingProfileOf(A, B)).not.toBeNull();
    await db
      .update(coachingRelationships)
      .set({ endedAt: new Date() })
      .where(eq(coachingRelationships.trainerId, A));
    expect(await trainingProfileOf(A, B)).toBeNull();
  });
});
