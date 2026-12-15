/**
 * Calendar feeds: one private iCal subscription per user, for their own
 * calendar only (a trainer's feed never holds their students' workouts).
 *
 * The token is a bearer secret that lives only in the feed URL. The table
 * keeps its SHA-256, so the plain token is returned exactly once, by
 * `create` or `reset`, and can't be shown again. Resetting replaces the
 * hash, so the old URL stops working at once.
 */
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { calendarFeeds } from "@/db/schema";
import { creatorsOf } from "@/lib/calendar";
import { generateToken, hashToken, isTokenFormat } from "@/lib/coaching/token";
import { workoutCalendar, type FeedWorkout } from "@/lib/ical";
import { addDays } from "@/lib/plan-dates";
import { DEFAULT_TIME_ZONE, todayIn } from "@/lib/today";
import { workoutsRepo, type Workout } from "@/lib/workouts-repo";

export type FeedStatus = { createdAt: Date } | null;

export const calendarFeedsRepo = {
  /** Whether `userId` has a feed, and since when. */
  async status(userId: string): Promise<FeedStatus> {
    const [row] = await db
      .select({ createdAt: calendarFeeds.createdAt })
      .from(calendarFeeds)
      .where(eq(calendarFeeds.userId, userId))
      .limit(1);
    return row ?? null;
  },

  /**
   * Turn the feed on. Returns the plain token, or null when the user already
   * has one: a second click must not silently break a link they've just
   * subscribed to (that's `reset`).
   */
  async create(userId: string): Promise<string | null> {
    const token = generateToken();
    const rows = await db
      .insert(calendarFeeds)
      .values({ userId, tokenHash: hashToken(token) })
      .onConflictDoNothing({ target: calendarFeeds.userId })
      .returning({ userId: calendarFeeds.userId });
    return rows.length > 0 ? token : null;
  },

  /** A new token for an existing feed; the old URL 404s from now on. Null when there's no feed. */
  async reset(userId: string): Promise<string | null> {
    const token = generateToken();
    const rows = await db
      .update(calendarFeeds)
      .set({ tokenHash: hashToken(token), createdAt: new Date() })
      .where(eq(calendarFeeds.userId, userId))
      .returning({ userId: calendarFeeds.userId });
    return rows.length > 0 ? token : null;
  },

  /** Turn the feed off. False when there was none. */
  async remove(userId: string): Promise<boolean> {
    const rows = await db
      .delete(calendarFeeds)
      .where(eq(calendarFeeds.userId, userId))
      .returning({ userId: calendarFeeds.userId });
    return rows.length > 0;
  },

  /** The user a token belongs to, or null. Malformed input never reaches the database. */
  async findUserByToken(token: unknown): Promise<string | null> {
    if (!isTokenFormat(token)) return null;
    const [row] = await db
      .select({ userId: calendarFeeds.userId })
      .from(calendarFeeds)
      .where(eq(calendarFeeds.tokenHash, hashToken(token)))
      .limit(1);
    return row?.userId ?? null;
  },
};

/** How far back and ahead a feed reaches, in days from today (UTC). */
export const FEED_DAYS_BACK = 90;
export const FEED_DAYS_AHEAD = 365;

/** Only the fields an event may show; never workout feedback (see `lib/ical`). */
function toFeedWorkout(w: Workout): FeedWorkout {
  return {
    id: w.id,
    userId: w.userId,
    createdBy: w.createdBy,
    date: w.date,
    type: w.type,
    notes: w.notes,
    structure: w.structure,
    done: w.done,
    updatedAt: w.updatedAt,
  };
}

/**
 * The iCal document for `token`, or null for an unknown token. Holds the
 * token owner's own workouts only, from 90 days ago to 365 days ahead,
 * assigned ones included; the owner's students' calendars never appear.
 */
export async function feedForToken(
  token: unknown,
  { host, now = new Date() }: { host: string; now?: Date },
): Promise<string | null> {
  const userId = await calendarFeedsRepo.findUserByToken(token);
  if (!userId) return null;
  const today = todayIn(DEFAULT_TIME_ZONE, now);
  const rows = await workoutsRepo.listByDateRange(
    userId,
    addDays(today, -FEED_DAYS_BACK),
    addDays(today, FEED_DAYS_AHEAD),
  );
  const creators = await creatorsOf(rows);
  return workoutCalendar(rows.map(toFeedWorkout), { host, creators });
}
