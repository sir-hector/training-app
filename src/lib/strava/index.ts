/**
 * Strava: a user's connection to their Strava account and the activities
 * imported from it.
 *
 * **Owner-only by construction.** Strava's API agreement allows showing a
 * user's Strava data only to that user (see CONTEXT.md, "Strava activity").
 * Every method takes the signed-in user's own id and scopes its query to it;
 * there is deliberately no method that takes a student id or a trainer id.
 * Suggestions (`./suggestions`) take a `CalendarScope` and put "viewer is
 * the owner" in their SQL, so a trainer's scope reads and writes nothing.
 * Nothing a trainer reads (`/app/students/*`, `lib/student-insights`,
 * `lib/calendar`) may import this module. An integration test enforces that.
 */
import { and, count, eq, exists, gte, inArray, ne, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { stravaActivities, stravaConnections, type StravaConnection } from "@/db/schema";
import { athleteDisplayName, parseActivity, type StravaActivityRow } from "./activity";
import { StravaApiError, stravaClient, type StravaTokens } from "./client";
import { decryptToken, encryptToken } from "./crypto";

export { isStravaEnabled } from "./config";
export { STRAVA_SCOPE, StravaApiError } from "./client";
export {
  EMPTY_STRAVA_CALENDAR,
  stravaSuggestions,
  type StravaCalendar,
  type StravaSuggestion,
} from "./suggestions";

/** How far back Connect and "Sync now" import. */
export const SYNC_DAYS = 30;
/** Refresh the access token when it expires sooner than this. */
export const REFRESH_MARGIN_MS = 5 * 60 * 1000;
/** Strava's maximum page size. */
const PAGE_SIZE = 100;
/** A ceiling on one import, far above 30 days of anyone's training. */
const MAX_PAGES = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

/** What Settings shows; no tokens. */
export type StravaStatus = {
  athleteId: number;
  athleteName: string;
  activityCount: number;
  connectedAt: Date;
};

/** The scopes Strava granted, as the callback's `scope` parameter lists them. */
export function grantsActivityRead(scope: string | null | undefined): boolean {
  const granted = (scope ?? "").split(/[,\s]+/);
  return granted.includes("activity:read_all") || granted.includes("activity:read");
}

function encryptedTokens(tokens: StravaTokens) {
  return {
    accessToken: encryptToken(tokens.accessToken),
    refreshToken: encryptToken(tokens.refreshToken),
    expiresAt: tokens.expiresAt,
  };
}

async function connectionOf(userId: string): Promise<StravaConnection | null> {
  const [row] = await db
    .select()
    .from(stravaConnections)
    .where(eq(stravaConnections.userId, userId))
    .limit(1);
  return row ?? null;
}

/**
 * A usable access token for this connection: the stored one, or a fresh one
 * (stored straight away) when it expires within `REFRESH_MARGIN_MS`.
 */
async function accessTokenFor(conn: StravaConnection, now: Date = new Date()): Promise<string> {
  if (conn.expiresAt.getTime() - now.getTime() > REFRESH_MARGIN_MS) {
    return decryptToken(conn.accessToken);
  }
  const tokens = await stravaClient.refresh(decryptToken(conn.refreshToken));
  await db
    .update(stravaConnections)
    .set(encryptedTokens(tokens))
    .where(eq(stravaConnections.userId, conn.userId));
  return tokens.accessToken;
}

/** Insert or refresh activities for `userId`. An id already owned by another user is left alone. */
async function upsertActivities(userId: string, rows: StravaActivityRow[]): Promise<void> {
  if (rows.length === 0) return;
  await db
    .insert(stravaActivities)
    .values(rows.map((r) => ({ ...r, userId })))
    .onConflictDoUpdate({
      target: stravaActivities.id,
      set: {
        startDateLocal: sql`excluded.start_date_local`,
        sportType: sql`excluded.sport_type`,
        name: sql`excluded.name`,
        distanceM: sql`excluded.distance_m`,
        movingTimeS: sql`excluded.moving_time_s`,
        elapsedTimeS: sql`excluded.elapsed_time_s`,
        updatedAt: sql`now()`,
      },
      // Spelled out: drizzle leaves columns unqualified inside raw SQL.
      setWhere: sql`${stravaActivities}.user_id = excluded.user_id`,
    });
}

/**
 * Import everything that started in the last `days` days, then drop stored
 * activities from that window that Strava no longer lists (deleted while a
 * webhook was missed). Returns how many activities Strava listed.
 */
async function importRecent(
  userId: string,
  accessToken: string,
  days: number,
  now: Date,
): Promise<number> {
  const after = new Date(now.getTime() - days * DAY_MS);
  const seen: number[] = [];
  let complete = false;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const items = await stravaClient.listActivities(accessToken, after, page, PAGE_SIZE);
    const rows = items.map(parseActivity).filter((r): r is StravaActivityRow => r !== null);
    await upsertActivities(userId, rows);
    seen.push(...rows.map((r) => r.id));
    if (items.length < PAGE_SIZE) {
      complete = true;
      break;
    }
  }

  if (complete) {
    // `after` is an instant; stored dates are the athlete's local day. Only
    // reconcile days safely inside the window, whatever the timezone.
    const safeFrom = new Date(after.getTime() + 2 * DAY_MS).toISOString().slice(0, 10);
    await db
      .delete(stravaActivities)
      .where(
        and(
          eq(stravaActivities.userId, userId),
          gte(stravaActivities.startDateLocal, safeFrom),
          seen.length > 0 ? notInArray(stravaActivities.id, seen) : undefined,
        ),
      );
  }
  return seen.length;
}

const webhookEventSchema = z.object({
  object_type: z.string(),
  object_id: z.number().int().positive(),
  aspect_type: z.string(),
  owner_id: z.number().int().positive(),
  updates: z.record(z.string(), z.unknown()).nullish(),
});

export type WebhookOutcome = "ignored" | "saved" | "deleted" | "disconnected";

export const strava = {
  /** The signed-in user's connection as Settings shows it, or null when not connected. */
  async status(userId: string): Promise<StravaStatus | null> {
    const [row] = await db
      .select({
        athleteId: stravaConnections.athleteId,
        athleteName: stravaConnections.athleteName,
        connectedAt: stravaConnections.createdAt,
        activityCount: count(stravaActivities.id),
      })
      .from(stravaConnections)
      .leftJoin(stravaActivities, eq(stravaActivities.userId, stravaConnections.userId))
      .where(eq(stravaConnections.userId, userId))
      .groupBy(stravaConnections.userId);
    return row ?? null;
  },

  /**
   * Finish the OAuth flow for `userId`: trade the code for tokens, store
   * them encrypted, and import the last `SYNC_DAYS` days (`imported` is null
   * when that import failed; the connection stays). A Strava account
   * links to one user: if it was linked to someone else, their connection
   * and activities are removed (the athlete just proved it is theirs). If
   * this user switches Strava accounts, the old account's activities go.
   */
  async connect(
    userId: string,
    code: string,
    scope: string,
    now: Date = new Date(),
  ): Promise<{ imported: number | null }> {
    const exchange = await stravaClient.exchangeCode(code);
    const athleteId = exchange.athlete.id;
    const values = {
      userId,
      athleteId,
      athleteName: athleteDisplayName(exchange.athlete),
      scope,
      ...encryptedTokens(exchange),
    };
    const otherOwners = db
      .select({ userId: stravaConnections.userId })
      .from(stravaConnections)
      .where(and(eq(stravaConnections.athleteId, athleteId), ne(stravaConnections.userId, userId)));

    await db.batch([
      db.delete(stravaActivities).where(inArray(stravaActivities.userId, otherOwners)),
      db
        .delete(stravaConnections)
        .where(
          and(eq(stravaConnections.athleteId, athleteId), ne(stravaConnections.userId, userId)),
        ),
      db.delete(stravaActivities).where(
        and(
          eq(stravaActivities.userId, userId),
          exists(
            db
              .select({ one: sql`1` })
              .from(stravaConnections)
              .where(
                and(
                  eq(stravaConnections.userId, userId),
                  ne(stravaConnections.athleteId, athleteId),
                ),
              ),
          ),
        ),
      ),
      db
        .insert(stravaConnections)
        .values(values)
        .onConflictDoUpdate({
          target: stravaConnections.userId,
          set: {
            athleteId: values.athleteId,
            athleteName: values.athleteName,
            scope: values.scope,
            accessToken: values.accessToken,
            refreshToken: values.refreshToken,
            expiresAt: values.expiresAt,
          },
        }),
    ]);

    // Connected either way; a failed import is retried by "Sync now".
    try {
      return { imported: await importRecent(userId, exchange.accessToken, SYNC_DAYS, now) };
    } catch (error) {
      console.error("Strava import after connect failed", error);
      return { imported: null };
    }
  },

  /** "Sync now": re-import the last `days` days. Null when the user isn't connected. */
  async sync(
    userId: string,
    days: number = SYNC_DAYS,
    now: Date = new Date(),
  ): Promise<{ imported: number } | null> {
    const conn = await connectionOf(userId);
    if (!conn) return null;
    const accessToken = await accessTokenFor(conn, now);
    return { imported: await importRecent(userId, accessToken, days, now) };
  },

  /**
   * "Disconnect": revoke the app on Strava, then delete every stored row for
   * this user, even when Strava can't be reached or refuses. False when
   * there was no connection.
   */
  async disconnect(userId: string): Promise<boolean> {
    const conn = await connectionOf(userId);
    if (!conn) return false;
    try {
      await stravaClient.deauthorize(await accessTokenFor(conn));
    } catch (error) {
      console.warn(
        "Strava deauthorize failed; deleting the connection anyway:",
        error instanceof Error ? error.message : error,
      );
    }
    await strava.removeAll(userId);
    return true;
  },

  /** Delete the user's connection and every imported activity. */
  async removeAll(userId: string): Promise<void> {
    await db.batch([
      db.delete(stravaActivities).where(eq(stravaActivities.userId, userId)),
      db.delete(stravaConnections).where(eq(stravaConnections.userId, userId)),
    ]);
  },

  /**
   * Apply one webhook event. Strava doesn't sign events, so the payload is
   * only a hint: activity events re-read the activity from Strava with the
   * owner's token (found: saved; 404: deleted), and a deauthorization is
   * acted on only once Strava rejects the stored token. Events for unknown
   * athletes or of unknown kinds are ignored.
   */
  async handleWebhookEvent(raw: unknown): Promise<WebhookOutcome> {
    const parsed = webhookEventSchema.safeParse(raw);
    if (!parsed.success) return "ignored";
    const event = parsed.data;

    const [conn] = await db
      .select()
      .from(stravaConnections)
      .where(eq(stravaConnections.athleteId, event.owner_id))
      .limit(1);
    if (!conn) return "ignored";

    if (event.object_type === "athlete") {
      const authorized = event.updates?.authorized;
      if (authorized !== "false" && authorized !== false) return "ignored";
      if (!(await revoked(conn))) return "ignored";
      await strava.removeAll(conn.userId);
      return "disconnected";
    }

    if (event.object_type !== "activity") return "ignored";
    const json = await stravaClient.getActivity(await accessTokenFor(conn), event.object_id);
    if (json === null) {
      await db
        .delete(stravaActivities)
        .where(
          and(eq(stravaActivities.id, event.object_id), eq(stravaActivities.userId, conn.userId)),
        );
      return "deleted";
    }
    const row = parseActivity(json);
    if (!row || row.id !== event.object_id) return "ignored";
    await upsertActivities(conn.userId, [row]);
    return "saved";
  },
};

/** Whether Strava has revoked this connection: its tokens no longer work. */
async function revoked(conn: StravaConnection): Promise<boolean> {
  try {
    return !(await stravaClient.tokenAccepted(await accessTokenFor(conn)));
  } catch (error) {
    // A refused refresh means the refresh token was revoked too.
    if (error instanceof StravaApiError && (error.status === 400 || error.status === 401)) {
      return true;
    }
    throw error;
  }
}

export type Strava = typeof strava;
