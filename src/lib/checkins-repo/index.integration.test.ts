/**
 * Integration tests against a real Postgres (Neon branch in CI, your own
 * branch locally via DATABASE_URL). Creates two throwaway users and deletes
 * them afterwards; check-ins cascade.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { dailyCheckins, users } from "@/db/schema";
import { checkinsRepo, type CheckinValues } from "./index";

const run = crypto.randomUUID().slice(0, 8);
const userA = `test-a-${run}`;
const userB = `test-b-${run}`;

const full: CheckinValues = { weightKg: 72.5, sleep: 4, energy: 3, soreness: 2 };

beforeAll(async () => {
  await db.insert(users).values([
    { id: userA, email: `${userA}@test.invalid`, name: "User A" },
    { id: userB, email: `${userB}@test.invalid`, name: "User B" },
  ]);
});

afterAll(async () => {
  await db.delete(users).where(inArray(users.id, [userA, userB]));
});

describe("checkinsRepo", () => {
  it("upsert → get round-trips, with weight as a number", async () => {
    const created = await checkinsRepo.upsert(userA, "2026-10-15", full);
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(created.userId).toBe(userA);
    expect(created.date).toBe("2026-10-15");
    expect(created).toMatchObject(full);
    expect(typeof created.weightKg).toBe("number");

    const read = await checkinsRepo.get(userA, "2026-10-15");
    expect(read?.id).toBe(created.id);
    expect(read).toMatchObject(full);
    expect(await checkinsRepo.get(userA, "2026-10-16")).toBeNull();
  });

  it("upsert on the same day updates in place: same id, values replaced, cleared when null", async () => {
    const first = await checkinsRepo.upsert(userA, "2026-10-20", full);
    const second = await checkinsRepo.upsert(userA, "2026-10-20", {
      weightKg: null,
      sleep: 1,
      energy: null,
      soreness: 5,
    });
    expect(second.id).toBe(first.id);
    expect(second).toMatchObject({ weightKg: null, sleep: 1, energy: null, soreness: 5 });
    expect(second.updatedAt.getTime()).toBeGreaterThanOrEqual(first.updatedAt.getTime());

    // Still exactly one row for that day.
    const rows = await checkinsRepo.listByDateRange(userA, "2026-10-20", "2026-10-20");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ weightKg: null, sleep: 1, energy: null, soreness: 5 });
  });

  it("rounds weight to one decimal", async () => {
    const row = await checkinsRepo.upsert(userA, "2026-10-21", { ...full, weightKg: 80.04 });
    expect(row.weightKg).toBe(80);
    const up = await checkinsRepo.upsert(userA, "2026-10-21", { ...full, weightKg: 80.05 });
    expect(up.weightKg).toBe(80.1);
  });

  it("listByDateRange is inclusive, ascending, and excludes outside days", async () => {
    await checkinsRepo.upsert(userA, "2026-11-30", full);
    await checkinsRepo.upsert(userA, "2026-11-01", full);
    await checkinsRepo.upsert(userA, "2026-12-01", full);
    await checkinsRepo.upsert(userA, "2026-10-31", full);

    const nov = await checkinsRepo.listByDateRange(userA, "2026-11-01", "2026-11-30");
    expect(nov.map((c) => c.date)).toEqual(["2026-11-01", "2026-11-30"]);
    expect(nov.every((c) => c.userId === userA)).toBe(true);
  });

  it("listReadinessByDateRange never includes weight", async () => {
    await checkinsRepo.upsert(userA, "2026-09-05", full);
    const rows = await checkinsRepo.listReadinessByDateRange(userA, "2026-09-01", "2026-09-30");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ date: "2026-09-05", sleep: 4, energy: 3, soreness: 2 });
    expect(Object.keys(rows[0])).not.toContain("weightKg");
    expect("weightKg" in rows[0]).toBe(false);
  });

  it("delete removes the check-in and reports whether it existed", async () => {
    await checkinsRepo.upsert(userA, "2026-07-07", full);
    expect(await checkinsRepo.delete(userA, "2026-07-07")).toBe(true);
    expect(await checkinsRepo.get(userA, "2026-07-07")).toBeNull();
    expect(await checkinsRepo.delete(userA, "2026-07-07")).toBe(false);
  });

  it("the database rejects out-of-range values and an empty check-in", async () => {
    const rejects = (values: CheckinValues) =>
      checkinsRepo.upsert(userA, "2026-08-01", values).then(
        () => "resolved",
        // Drizzle wraps the driver error; the constraint name is in the cause.
        (err: Error & { cause?: Error }) => err.cause?.message ?? err.message,
      );
    await expect(rejects({ ...full, weightKg: 19.9 })).resolves.toMatch(/weight_kg_range/);
    await expect(rejects({ ...full, weightKg: 400.1 })).resolves.toMatch(/weight_kg_range/);
    await expect(rejects({ ...full, sleep: 6 as never })).resolves.toMatch(/sleep_range/);
    await expect(rejects({ ...full, energy: 0 as never })).resolves.toMatch(/energy_range/);
    await expect(rejects({ ...full, soreness: 9 as never })).resolves.toMatch(/soreness_range/);
    await expect(
      rejects({ weightKg: null, sleep: null, energy: null, soreness: null }),
    ).resolves.toMatch(/some_value/);
    expect(await checkinsRepo.get(userA, "2026-08-01")).toBeNull();
  });

  it("CRITICAL: get/list never return another user's check-ins", async () => {
    await checkinsRepo.upsert(userA, "2026-09-10", full);
    await checkinsRepo.upsert(userB, "2026-09-10", { ...full, weightKg: 99.9 });

    expect((await checkinsRepo.get(userA, "2026-09-10"))?.weightKg).toBe(72.5);
    expect((await checkinsRepo.get(userB, "2026-09-10"))?.weightKg).toBe(99.9);

    const forA = await checkinsRepo.listByDateRange(userA, "2026-09-10", "2026-09-10");
    const forB = await checkinsRepo.listByDateRange(userB, "2026-09-10", "2026-09-10");
    expect(forA.map((c) => c.userId)).toEqual([userA]);
    expect(forB.map((c) => c.userId)).toEqual([userB]);
    const readinessB = await checkinsRepo.listReadinessByDateRange(
      userB,
      "2026-09-10",
      "2026-09-10",
    );
    expect(readinessB.map((c) => c.userId)).toEqual([userB]);
  });

  it("CRITICAL: upsert for the same date creates separate rows per user, never overwrites", async () => {
    const a = await checkinsRepo.upsert(userA, "2026-09-11", { ...full, sleep: 5 });
    const b = await checkinsRepo.upsert(userB, "2026-09-11", { ...full, sleep: 1 });
    expect(a.id).not.toBe(b.id);
    expect((await checkinsRepo.get(userA, "2026-09-11"))?.sleep).toBe(5);
    expect((await checkinsRepo.get(userB, "2026-09-11"))?.sleep).toBe(1);
  });

  it("CRITICAL: delete cannot remove another user's check-in", async () => {
    await checkinsRepo.upsert(userB, "2026-09-12", full);
    expect(await checkinsRepo.delete(userA, "2026-09-12")).toBe(false);
    expect(await checkinsRepo.get(userB, "2026-09-12")).not.toBeNull();
  });

  it("deleting a user cascades their check-ins", async () => {
    const tmp = `test-c-${run}`;
    await db.insert(users).values({ id: tmp, email: `${tmp}@test.invalid` });
    await checkinsRepo.upsert(tmp, "2026-10-20", full);
    await db.delete(users).where(eq(users.id, tmp));
    const left = await db.select().from(dailyCheckins).where(eq(dailyCheckins.userId, tmp));
    expect(left).toHaveLength(0);
  });
});
