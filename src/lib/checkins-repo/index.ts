import { and, asc, eq, gte, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { dailyCheckins, type DailyCheckin } from "@/db/schema";

export type { DailyCheckin };

/** A point on one of the three 1–5 readiness scales. */
export type CheckinScale = 1 | 2 | 3 | 4 | 5;

/**
 * Everything a check-in records. `null` means "not recorded"; every upsert
 * writes all four so an edit can clear a value. At least one must be set
 * (the database rejects an empty check-in). Validate with `checkin-form`
 * before calling.
 */
export type CheckinValues = {
  weightKg: number | null;
  sleep: CheckinScale | null;
  energy: CheckinScale | null;
  soreness: CheckinScale | null;
};

/** A check-in without body weight, for readers who may not see it (trainers). */
export type ReadinessCheckin = Omit<DailyCheckin, "weightKg">;

const READINESS_COLUMNS = {
  id: dailyCheckins.id,
  userId: dailyCheckins.userId,
  date: dailyCheckins.date,
  sleep: dailyCheckins.sleep,
  energy: dailyCheckins.energy,
  soreness: dailyCheckins.soreness,
  createdAt: dailyCheckins.createdAt,
  updatedAt: dailyCheckins.updatedAt,
};

/**
 * Data access for daily check-ins. **Every method takes `userId` first and
 * scopes its query to it**, like `workoutsRepo`: no method here can return
 * or touch another user's rows.
 *
 * A check-in is addressed by (user, date), never by id: there is at most one
 * per user per day.
 */
export const checkinsRepo = {
  /**
   * Record or replace the check-in for `date` ("YYYY-MM-DD"). All four values
   * are written, so passing `null` clears a previously recorded one.
   */
  async upsert(userId: string, date: string, values: CheckinValues): Promise<DailyCheckin> {
    const [row] = await db
      .insert(dailyCheckins)
      .values({ userId, date, ...values })
      .onConflictDoUpdate({
        target: [dailyCheckins.userId, dailyCheckins.date],
        set: { ...values, updatedAt: sql`now()` },
      })
      .returning();
    return row;
  },

  async get(userId: string, date: string): Promise<DailyCheckin | null> {
    const [row] = await db
      .select()
      .from(dailyCheckins)
      .where(and(eq(dailyCheckins.userId, userId), eq(dailyCheckins.date, date)))
      .limit(1);
    return row ?? null;
  },

  /** Check-ins with `from <= date <= to` (inclusive), oldest first. */
  async listByDateRange(userId: string, from: string, to: string): Promise<DailyCheckin[]> {
    return db
      .select()
      .from(dailyCheckins)
      .where(
        and(
          eq(dailyCheckins.userId, userId),
          gte(dailyCheckins.date, from),
          lte(dailyCheckins.date, to),
        ),
      )
      .orderBy(asc(dailyCheckins.date));
  },

  /**
   * Like `listByDateRange`, but body weight never leaves the database: the
   * column isn't selected. For views where weight is private (a trainer
   * looking at a student's readiness).
   */
  async listReadinessByDateRange(
    userId: string,
    from: string,
    to: string,
  ): Promise<ReadinessCheckin[]> {
    return db
      .select(READINESS_COLUMNS)
      .from(dailyCheckins)
      .where(
        and(
          eq(dailyCheckins.userId, userId),
          gte(dailyCheckins.date, from),
          lte(dailyCheckins.date, to),
        ),
      )
      .orderBy(asc(dailyCheckins.date));
  },

  /** Remove the check-in for `date`. Returns false when there was none for this user. */
  async delete(userId: string, date: string): Promise<boolean> {
    const rows = await db
      .delete(dailyCheckins)
      .where(and(eq(dailyCheckins.userId, userId), eq(dailyCheckins.date, date)))
      .returning({ id: dailyCheckins.id });
    return rows.length > 0;
  },
};

export type CheckinsRepo = typeof checkinsRepo;
