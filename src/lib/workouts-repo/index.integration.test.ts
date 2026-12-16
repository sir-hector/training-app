/**
 * Integration tests against a real Postgres (Neon branch in CI, your own
 * branch locally via DATABASE_URL). Creates two throwaway users and deletes
 * them afterwards; workouts cascade.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { users, workouts } from "@/db/schema";
import { EMPTY_FEEDBACK } from "@/lib/workout-feedback";
import type { WorkoutStructure } from "@/lib/workout-structure";
import { workoutsRepo } from "./index";

const run = crypto.randomUUID().slice(0, 8);
const userA = `test-a-${run}`;
const userB = `test-b-${run}`;

beforeAll(async () => {
  await db.insert(users).values([
    { id: userA, email: `${userA}@test.invalid`, name: "User A" },
    { id: userB, email: `${userB}@test.invalid`, name: "User B" },
  ]);
});

afterAll(async () => {
  await db.delete(users).where(inArray(users.id, [userA, userB]));
});

describe("workoutsRepo", () => {
  it("create → listByDateRange round-trips", async () => {
    const created = await workoutsRepo.create(userA, {
      createdBy: userA,
      date: "2026-10-15",
      type: "run",
      notes: "  easy 5k  ",
    });
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(created.userId).toBe(userA);
    expect(created.date).toBe("2026-10-15");
    expect(created.type).toBe("run");
    expect(created.notes).toBe("easy 5k");
    expect(created.done).toBe(false);
    expect(created.completedAt).toBeNull();

    const listed = await workoutsRepo.listByDateRange(userA, "2026-10-01", "2026-10-31");
    expect(listed.map((w) => w.id)).toContain(created.id);
  });

  it("stores empty notes as null", async () => {
    const w = await workoutsRepo.create(userA, {
      createdBy: userA,
      date: "2026-10-16",
      type: "gym",
      notes: "   ",
    });
    expect(w.notes).toBeNull();
  });

  it("listByDateRange is inclusive on both ends and excludes outside days", async () => {
    await workoutsRepo.create(userA, { createdBy: userA, date: "2026-11-01", type: "bike" });
    await workoutsRepo.create(userA, { createdBy: userA, date: "2026-11-30", type: "bike" });
    await workoutsRepo.create(userA, { createdBy: userA, date: "2026-12-01", type: "bike" });

    const nov = await workoutsRepo.listByDateRange(userA, "2026-11-01", "2026-11-30");
    expect(nov.map((w) => w.date).sort()).toEqual(["2026-11-01", "2026-11-30"]);
    expect(nov.every((w) => w.userId === userA)).toBe(true);
  });

  it("CRITICAL: never returns another user's workouts", async () => {
    const a = await workoutsRepo.create(userA, {
      createdBy: userA,
      date: "2026-09-10",
      type: "tempo",
    });
    const b = await workoutsRepo.create(userB, {
      createdBy: userB,
      date: "2026-09-10",
      type: "tempo",
    });

    const forA = await workoutsRepo.listByDateRange(userA, "2026-09-01", "2026-09-30");
    const forB = await workoutsRepo.listByDateRange(userB, "2026-09-01", "2026-09-30");

    expect(forA.map((w) => w.id)).toEqual([a.id]);
    expect(forB.map((w) => w.id)).toEqual([b.id]);

    // findById with the wrong user must behave as "not found", not leak.
    expect(await workoutsRepo.findById(userA, b.id)).toBeNull();
    expect(await workoutsRepo.findById(userB, b.id)).not.toBeNull();
  });

  it("setDone stamps completed_at on true and clears it on false", async () => {
    const w = await workoutsRepo.create(userA, {
      createdBy: userA,
      date: "2026-08-01",
      type: "run",
    });

    const on = await workoutsRepo.setDone(userA, w.id, true);
    expect(on?.done).toBe(true);
    expect(on?.completedAt).toBeInstanceOf(Date);
    const firstStamp = on!.completedAt!.getTime();

    // Re-marking done keeps the original completion time.
    const again = await workoutsRepo.setDone(userA, w.id, true);
    expect(again?.completedAt?.getTime()).toBe(firstStamp);

    const off = await workoutsRepo.setDone(userA, w.id, false);
    expect(off?.done).toBe(false);
    expect(off?.completedAt).toBeNull();

    const onAgain = await workoutsRepo.setDone(userA, w.id, true);
    expect(onAgain?.done).toBe(true);
    expect(onAgain?.completedAt?.getTime()).toBeGreaterThanOrEqual(firstStamp);

    // Persisted, not just returned.
    const reread = await workoutsRepo.findById(userA, w.id);
    expect(reread?.done).toBe(true);
    expect(reread?.completedAt).not.toBeNull();
  });

  it("CRITICAL: setDone cannot touch another user's workout", async () => {
    const b = await workoutsRepo.create(userB, {
      createdBy: userB,
      date: "2026-08-02",
      type: "bike",
    });
    expect(await workoutsRepo.setDone(userA, b.id, true)).toBeNull();
    const untouched = await workoutsRepo.findById(userB, b.id);
    expect(untouched?.done).toBe(false);
    expect(untouched?.completedAt).toBeNull();
  });

  it("update changes only the given fields and persists them", async () => {
    const w = await workoutsRepo.create(userA, {
      createdBy: userA,
      date: "2026-07-01",
      type: "run",
      notes: "old",
    });

    const updated = await workoutsRepo.update(userA, w.id, { type: "tempo", notes: "  new  " });
    expect(updated?.type).toBe("tempo");
    expect(updated?.notes).toBe("new");
    expect(updated?.date).toBe("2026-07-01");

    const moved = await workoutsRepo.update(userA, w.id, { date: "2026-07-03", notes: "" });
    expect(moved?.date).toBe("2026-07-03");
    expect(moved?.notes).toBeNull();
    expect(moved?.type).toBe("tempo");

    const reread = await workoutsRepo.findById(userA, w.id);
    expect(reread).toMatchObject({ date: "2026-07-03", type: "tempo", notes: null });
  });

  it("CRITICAL: update cannot touch another user's workout", async () => {
    const b = await workoutsRepo.create(userB, {
      createdBy: userB,
      date: "2026-07-05",
      type: "bike",
      notes: "mine",
    });
    expect(await workoutsRepo.update(userA, b.id, { notes: "hijacked", type: "gym" })).toBeNull();
    expect(await workoutsRepo.findById(userB, b.id)).toMatchObject({ notes: "mine", type: "bike" });
  });

  it("delete removes the workout", async () => {
    const w = await workoutsRepo.create(userA, {
      createdBy: userA,
      date: "2026-07-07",
      type: "gym",
    });
    expect(await workoutsRepo.delete(userA, w.id)).toBe(true);
    expect(await workoutsRepo.findById(userA, w.id)).toBeNull();
    expect(await workoutsRepo.delete(userA, w.id)).toBe(false);
  });

  it("CRITICAL: delete cannot remove another user's workout", async () => {
    const b = await workoutsRepo.create(userB, {
      createdBy: userB,
      date: "2026-07-08",
      type: "gym",
    });
    expect(await workoutsRepo.delete(userA, b.id)).toBe(false);
    expect(await workoutsRepo.findById(userB, b.id)).not.toBeNull();
  });

  it("creates without structure by default (existing behaviour unchanged)", async () => {
    const w = await workoutsRepo.create(userA, {
      createdBy: userA,
      date: "2026-06-01",
      type: "run",
      notes: "easy",
    });
    expect(w.structure).toBeNull();
  });

  it("structure round-trips through create and update; null clears it", async () => {
    const gym: WorkoutStructure = {
      kind: "strength",
      exercises: [
        {
          name: "Squat",
          sets: [
            { reps: 5, weightKg: 100 },
            { reps: 5, weightKg: 100 },
          ],
        },
        { name: "Pull-up", sets: [{ reps: 8 }] },
      ],
    };
    const created = await workoutsRepo.create(userA, {
      createdBy: userA,
      date: "2026-06-02",
      type: "gym",
      structure: gym,
    });
    expect(created.structure).toEqual(gym);
    expect((await workoutsRepo.findById(userA, created.id))?.structure).toEqual(gym);

    const tempo: WorkoutStructure = {
      kind: "intervals",
      warmupMin: 15,
      repeats: [{ count: 3, durationS: 600, targetPace: "4:05", restS: 120 }],
    };
    const updated = await workoutsRepo.update(userA, created.id, {
      type: "tempo",
      structure: tempo,
    });
    expect(updated?.structure).toEqual(tempo);

    // Updating other fields leaves the structure alone.
    const notesOnly = await workoutsRepo.update(userA, created.id, { notes: "felt good" });
    expect(notesOnly?.structure).toEqual(tempo);

    const cleared = await workoutsRepo.update(userA, created.id, { structure: null });
    expect(cleared?.structure).toBeNull();
    // Stored as SQL NULL, not a JSON null.
    const [row] = await db
      .select({ id: workouts.id })
      .from(workouts)
      .where(and(eq(workouts.id, created.id), isNull(workouts.structure)));
    expect(row?.id).toBe(created.id);
  });

  it("CRITICAL: update cannot change another user's structure", async () => {
    const mine: WorkoutStructure = { kind: "endurance", distanceKm: 18 };
    const b = await workoutsRepo.create(userB, {
      createdBy: userB,
      date: "2026-06-03",
      type: "long_run",
      structure: mine,
    });
    expect(await workoutsRepo.update(userA, b.id, { structure: null })).toBeNull();
    expect(
      await workoutsRepo.update(userA, b.id, {
        structure: { kind: "endurance", distanceKm: 1 },
      }),
    ).toBeNull();
    expect((await workoutsRepo.findById(userB, b.id))?.structure).toEqual(mine);
  });

  it("deleting a user cascades their workouts", async () => {
    const tmp = `test-c-${run}`;
    await db.insert(users).values({ id: tmp, email: `${tmp}@test.invalid` });
    await workoutsRepo.create(tmp, { createdBy: tmp, date: "2026-10-20", type: "other" });
    await db.delete(users).where(eq(users.id, tmp));
    const left = await db.select().from(workouts).where(eq(workouts.userId, tmp));
    expect(left).toHaveLength(0);
  });
});

describe("workoutsRepo.setExerciseDone", () => {
  const threeExercises: WorkoutStructure = {
    kind: "strength",
    exercises: [
      { name: "Squat", sets: [{ reps: 5, weightKg: 80 }] },
      { name: "Bench", sets: [{ reps: 8 }] },
      { name: "Row", sets: [{ reps: 10 }] },
    ],
  };
  const doneFlags = (w: { structure: WorkoutStructure | null } | null) =>
    w?.structure?.kind === "strength" ? w.structure.exercises.map((e) => e.done ?? false) : null;

  const gym = () =>
    workoutsRepo.create(userA, {
      createdBy: userA,
      date: "2026-06-01",
      type: "gym",
      structure: threeExercises,
    });

  it("ticks and unticks one exercise, leaving the others and the workout alone", async () => {
    const w = await gym();
    const on = await workoutsRepo.setExerciseDone(userA, w.id, 1, true);
    expect(doneFlags(on)).toEqual([false, true, false]);
    expect(on?.done).toBe(false);
    expect(on?.completedAt).toBeNull();
    expect(doneFlags(await workoutsRepo.findById(userA, w.id))).toEqual([false, true, false]);

    const off = await workoutsRepo.setExerciseDone(userA, w.id, 1, false);
    expect(doneFlags(off)).toEqual([false, false, false]);
    // Unticked means absent, not `false`.
    expect(off?.structure?.kind === "strength" && "done" in off.structure.exercises[1]).toBe(false);
    // Names and sets are untouched.
    expect(off?.structure).toEqual(threeExercises);
  });

  it("ticking the last exercise marks the workout done with completed_at", async () => {
    const w = await gym();
    await workoutsRepo.setExerciseDone(userA, w.id, 0, true);
    await workoutsRepo.setExerciseDone(userA, w.id, 2, true);
    const before = Date.now();
    const last = await workoutsRepo.setExerciseDone(userA, w.id, 1, true);
    expect(doneFlags(last)).toEqual([true, true, true]);
    expect(last?.done).toBe(true);
    expect(last?.completedAt).toBeInstanceOf(Date);
    // Allow for clock skew between this machine and the database.
    expect(last!.completedAt!.getTime()).toBeGreaterThan(before - 60_000);

    // Ticking an already-ticked exercise of a done workout keeps the stamp.
    const again = await workoutsRepo.setExerciseDone(userA, w.id, 1, true);
    expect(again?.done).toBe(true);
    expect(again?.completedAt?.getTime()).toBe(last!.completedAt!.getTime());
  });

  it("unticking one exercise of a done workout marks it not done", async () => {
    const w = await gym();
    for (const i of [0, 1, 2]) await workoutsRepo.setExerciseDone(userA, w.id, i, true);
    const off = await workoutsRepo.setExerciseDone(userA, w.id, 0, false);
    expect(doneFlags(off)).toEqual([false, true, true]);
    expect(off?.done).toBe(false);
    expect(off?.completedAt).toBeNull();
  });

  it("marking the whole workout done/not done doesn't change ticks; ticks keep a manual done", async () => {
    const w = await gym();
    await workoutsRepo.setExerciseDone(userA, w.id, 0, true);
    const done = await workoutsRepo.setDone(userA, w.id, true);
    expect(doneFlags(done)).toEqual([true, false, false]);
    // Ticking another (not the last) exercise of a manually done workout keeps it done.
    const ticked = await workoutsRepo.setExerciseDone(userA, w.id, 1, true);
    expect(ticked?.done).toBe(true);
    expect(ticked?.completedAt?.getTime()).toBe(done!.completedAt!.getTime());
    const notDone = await workoutsRepo.setDone(userA, w.id, false);
    expect(doneFlags(notDone)).toEqual([true, true, false]);
  });

  it("returns null for an out-of-range index or a non-strength workout", async () => {
    const w = await gym();
    expect(await workoutsRepo.setExerciseDone(userA, w.id, 3, true)).toBeNull();
    expect(await workoutsRepo.setExerciseDone(userA, w.id, -1, true)).toBeNull();
    expect(await workoutsRepo.setExerciseDone(userA, w.id, 0.5, true)).toBeNull();
    expect((await workoutsRepo.findById(userA, w.id))?.structure).toEqual(threeExercises);

    const run = await workoutsRepo.create(userA, {
      createdBy: userA,
      date: "2026-06-02",
      type: "long_run",
      structure: { kind: "endurance", distanceKm: 18 },
    });
    expect(await workoutsRepo.setExerciseDone(userA, run.id, 0, true)).toBeNull();
    const plain = await workoutsRepo.create(userA, {
      createdBy: userA,
      date: "2026-06-02",
      type: "gym",
    });
    expect(await workoutsRepo.setExerciseDone(userA, plain.id, 0, true)).toBeNull();
    expect((await workoutsRepo.findById(userA, run.id))?.structure).toEqual({
      kind: "endurance",
      distanceKm: 18,
    });
  });

  it("CRITICAL: setExerciseDone cannot touch another user's workout", async () => {
    const b = await workoutsRepo.create(userB, {
      createdBy: userB,
      date: "2026-06-03",
      type: "gym",
      structure: { kind: "strength", exercises: [threeExercises.exercises[0]] },
    });
    expect(await workoutsRepo.setExerciseDone(userA, b.id, 0, true)).toBeNull();
    const untouched = await workoutsRepo.findById(userB, b.id);
    expect(doneFlags(untouched)).toEqual([false]);
    expect(untouched?.done).toBe(false);
    expect(untouched?.completedAt).toBeNull();
  });

  describe("setFeedback", () => {
    const FEEDBACK = {
      effort: 7,
      actualDurationMin: 45,
      actualDistanceM: 9_870,
      pain: true,
      painLocation: "left knee",
      feedbackNote: "hard but fine",
    };

    it("round-trips feedback on a done workout and can clear it", async () => {
      const w = await workoutsRepo.create(userA, {
        createdBy: userA,
        date: "2026-05-01",
        type: "run",
      });
      await workoutsRepo.setDone(userA, w.id, true);

      const saved = await workoutsRepo.setFeedback(userA, w.id, FEEDBACK);
      expect(saved).toMatchObject(FEEDBACK);
      expect(await workoutsRepo.findById(userA, w.id)).toMatchObject(FEEDBACK);

      const cleared = await workoutsRepo.setFeedback(userA, w.id, EMPTY_FEEDBACK);
      expect(cleared).toMatchObject(EMPTY_FEEDBACK);
      expect(await workoutsRepo.findById(userA, w.id)).toMatchObject(EMPTY_FEEDBACK);
    });

    it("drops the pain location when pain is off", async () => {
      const w = await workoutsRepo.create(userA, {
        createdBy: userA,
        date: "2026-05-02",
        type: "run",
      });
      await workoutsRepo.setDone(userA, w.id, true);
      const saved = await workoutsRepo.setFeedback(userA, w.id, {
        ...EMPTY_FEEDBACK,
        pain: false,
        painLocation: "knee",
      });
      expect(saved?.pain).toBe(false);
      expect(saved?.painLocation).toBeNull();
    });

    it("refuses feedback on a workout that isn't done", async () => {
      const w = await workoutsRepo.create(userA, {
        createdBy: userA,
        date: "2026-05-03",
        type: "gym",
      });
      expect(await workoutsRepo.setFeedback(userA, w.id, FEEDBACK)).toBeNull();
      expect(await workoutsRepo.findById(userA, w.id)).toMatchObject(EMPTY_FEEDBACK);
    });

    it("CRITICAL: cannot write feedback on another user's workout", async () => {
      const b = await workoutsRepo.create(userB, {
        createdBy: userB,
        date: "2026-05-04",
        type: "gym",
      });
      await workoutsRepo.setDone(userB, b.id, true);
      expect(await workoutsRepo.setFeedback(userA, b.id, FEEDBACK)).toBeNull();
      expect(await workoutsRepo.findById(userB, b.id)).toMatchObject(EMPTY_FEEDBACK);
    });

    it("keeps feedback when the workout is un-marked done, and shows it again when re-marked", async () => {
      const w = await workoutsRepo.create(userA, {
        createdBy: userA,
        date: "2026-05-05",
        type: "run",
      });
      await workoutsRepo.setDone(userA, w.id, true);
      await workoutsRepo.setFeedback(userA, w.id, FEEDBACK);

      const off = await workoutsRepo.setDone(userA, w.id, false);
      expect(off?.done).toBe(false);
      expect(off).toMatchObject(FEEDBACK);

      const on = await workoutsRepo.setDone(userA, w.id, true);
      expect(on).toMatchObject({ done: true, ...FEEDBACK });
    });

    it("keeps feedback when unticking an exercise un-marks a strength workout", async () => {
      const w = await workoutsRepo.create(userA, {
        createdBy: userA,
        date: "2026-05-06",
        type: "gym",
        structure: {
          kind: "strength",
          exercises: [{ name: "Squat", sets: [{ reps: 5 }], done: true }],
        },
      });
      await workoutsRepo.setDone(userA, w.id, true);
      await workoutsRepo.setFeedback(userA, w.id, FEEDBACK);

      const reopened = await workoutsRepo.setExerciseDone(userA, w.id, 0, false);
      expect(reopened?.done).toBe(false);
      expect(reopened).toMatchObject(FEEDBACK);
    });

    it("the database rejects an effort outside 1–10 and a duration outside 1–1440", async () => {
      const w = await workoutsRepo.create(userA, {
        createdBy: userA,
        date: "2026-05-07",
        type: "run",
      });
      await workoutsRepo.setDone(userA, w.id, true);
      // Drizzle wraps the Postgres error; the constraint name is on the cause.
      const violation = (p: Promise<unknown>) =>
        p.then(
          () => "resolved",
          (e: unknown) => String((e as { cause?: Error }).cause?.message ?? e),
        );
      await expect(
        violation(workoutsRepo.setFeedback(userA, w.id, { ...EMPTY_FEEDBACK, effort: 11 })),
      ).resolves.toMatch(/workouts_effort_range/);
      await expect(
        violation(
          workoutsRepo.setFeedback(userA, w.id, { ...EMPTY_FEEDBACK, actualDurationMin: 0 }),
        ),
      ).resolves.toMatch(/workouts_actual_duration_min_range/);
      await expect(
        violation(
          workoutsRepo.setFeedback(userA, w.id, { ...EMPTY_FEEDBACK, actualDistanceM: 1_000_001 }),
        ),
      ).resolves.toMatch(/workouts_actual_distance_m_range/);
      expect(await workoutsRepo.findById(userA, w.id)).toMatchObject(EMPTY_FEEDBACK);
    });
  });

  describe("createdBy and WorkoutScope (ADR 0001)", () => {
    it("create records createdBy, which may differ from the owner", async () => {
      const own = await workoutsRepo.create(userA, {
        createdBy: userA,
        date: "2026-04-01",
        type: "run",
      });
      expect(own.createdBy).toBe(userA);
      const assigned = await workoutsRepo.create(userA, {
        createdBy: userB,
        date: "2026-04-01",
        type: "gym",
      });
      expect(assigned.userId).toBe(userA);
      expect(assigned.createdBy).toBe(userB);
    });

    it("update/delete/findById with { createdBy } match only that creator's rows", async () => {
      const own = await workoutsRepo.create(userA, {
        createdBy: userA,
        date: "2026-04-02",
        type: "run",
      });
      const assigned = await workoutsRepo.create(userA, {
        createdBy: userB,
        date: "2026-04-02",
        type: "gym",
      });
      const scope = { createdBy: userB };

      // The owner's own row is out of B's scope: nothing read or written.
      expect(await workoutsRepo.findById(userA, own.id, scope)).toBeNull();
      expect(await workoutsRepo.update(userA, own.id, { notes: "x" }, scope)).toBeNull();
      expect(await workoutsRepo.update(userA, own.id, {}, scope)).toBeNull();
      expect(await workoutsRepo.delete(userA, own.id, scope)).toBe(false);
      expect((await workoutsRepo.findById(userA, own.id))?.notes).toBeNull();

      // B's own row is in scope.
      expect((await workoutsRepo.findById(userA, assigned.id, scope))?.id).toBe(assigned.id);
      expect((await workoutsRepo.update(userA, assigned.id, { notes: "y" }, scope))?.notes).toBe(
        "y",
      );
      expect(await workoutsRepo.delete(userA, assigned.id, scope)).toBe(true);
      expect(await workoutsRepo.findById(userA, assigned.id)).toBeNull();
    });

    it("a scope never widens access: the owner check stays in the WHERE clause", async () => {
      // B created this row on A's calendar, but it's still A's row, not B's.
      const assigned = await workoutsRepo.create(userA, {
        createdBy: userB,
        date: "2026-04-03",
        type: "gym",
      });
      expect(await workoutsRepo.findById(userB, assigned.id, { createdBy: userB })).toBeNull();
      expect(
        await workoutsRepo.update(userB, assigned.id, { notes: "x" }, { createdBy: userB }),
      ).toBeNull();
      expect(await workoutsRepo.delete(userB, assigned.id, { createdBy: userB })).toBe(false);
      expect(await workoutsRepo.findById(userA, assigned.id)).not.toBeNull();
    });

    it("the unscoped default behaves as before", async () => {
      const assigned = await workoutsRepo.create(userA, {
        createdBy: userB,
        date: "2026-04-04",
        type: "gym",
      });
      expect((await workoutsRepo.update(userA, assigned.id, { notes: "mine now" }))?.notes).toBe(
        "mine now",
      );
      expect(await workoutsRepo.delete(userA, assigned.id)).toBe(true);
    });
  });
});
