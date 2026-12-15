import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { users, workoutCommentReads, workoutComments, workouts } from "@/db/schema";
import type { CalendarScope } from "@/lib/calendar";
import { displayName } from "@/lib/display-name";

export { COMMENT_BODY_MAX_LENGTH, parseCommentBody } from "./body";

/** What an author shows as once their account is deleted. */
export const FORMER_USER = "Former user";

/** One comment as the dialog shows it. */
export type WorkoutComment = {
  id: string;
  workoutId: string;
  /** Null once the author's account is deleted. */
  authorId: string | null;
  /** The author's display name, or "Former user". */
  authorName: string;
  body: string;
  createdAt: Date;
  /** Written by the viewer, so they may delete it. */
  mine: boolean;
};

/** Per workout, for the card: how many comments, and any unread by the viewer. */
export type CommentSummary = {
  commentCount: number;
  /** A comment by someone else is newer than the viewer last opened the thread. */
  unread: boolean;
};

function authorName(author: { name: string | null; email: string | null } | null): string {
  return author ? displayName(author) : FORMER_USER;
}

/** `workouts.id = workoutId AND workouts.user_id = scope.ownerId`: the workout is on this calendar. */
function onCalendar(scope: CalendarScope, workoutId: string) {
  return and(eq(workouts.id, workoutId), eq(workouts.userId, scope.ownerId));
}

/**
 * Data access for workout comments. **Every method takes a `CalendarScope`**,
 * which only `resolveCalendar` hands out, and puts `workouts.user_id =
 * scope.ownerId` in the same statement as the read or write, so a workout id
 * from another calendar matches nothing. Nothing here checks the coaching
 * relationship again: holding a scope means `resolveCalendar` did.
 *
 * Callers go through `calendarComments` in `lib/calendar`, never Drizzle.
 */
export const commentsRepo = {
  /**
   * The workout's thread, oldest first; null when the workout isn't on this
   * calendar. One statement: the workout row, left-joined to its comments.
   */
  async list(scope: CalendarScope, workoutId: string): Promise<WorkoutComment[] | null> {
    const rows = await db
      .select({
        id: workoutComments.id,
        authorId: workoutComments.authorId,
        body: workoutComments.body,
        createdAt: workoutComments.createdAt,
        authorName: users.name,
        authorEmail: users.email,
      })
      .from(workouts)
      .leftJoin(workoutComments, eq(workoutComments.workoutId, workouts.id))
      .leftJoin(users, eq(users.id, workoutComments.authorId))
      .where(onCalendar(scope, workoutId))
      .orderBy(asc(workoutComments.createdAt), asc(workoutComments.id));
    if (rows.length === 0) return null;
    return rows.flatMap((r) =>
      r.id === null || r.body === null || r.createdAt === null
        ? []
        : [
            {
              id: r.id,
              workoutId,
              authorId: r.authorId,
              authorName: authorName(
                r.authorId === null ? null : { name: r.authorName, email: r.authorEmail },
              ),
              body: r.body,
              createdAt: r.createdAt,
              mine: r.authorId === scope.viewerId,
            },
          ],
    );
  },

  /**
   * Add a comment by the viewer. One statement: the row is only inserted
   * when the workout is on this calendar. Null otherwise. Validate `body`
   * with `parseCommentBody` first; the check constraint backs it up.
   */
  async post(
    scope: CalendarScope,
    workoutId: string,
    body: string,
  ): Promise<WorkoutComment | null> {
    const [row] = await db
      .insert(workoutComments)
      .select(
        db
          .select({
            // Same keys, same order as the table definition.
            id: sql`gen_random_uuid()`.as("id"),
            workoutId: workouts.id,
            authorId: sql`${scope.viewerId}::text`.as("author_id"),
            body: sql`${body}::text`.as("body"),
            createdAt: sql`now()`.as("created_at"),
          })
          .from(workouts)
          .where(onCalendar(scope, workoutId)),
      )
      .returning();
    if (!row) return null;
    const [author] = await db
      .select({ name: users.name, email: users.email })
      .from(users)
      .where(eq(users.id, scope.viewerId));
    return {
      id: row.id,
      workoutId: row.workoutId,
      authorId: row.authorId,
      authorName: authorName(author ?? null),
      body: row.body,
      createdAt: row.createdAt,
      mine: true,
    };
  },

  /**
   * Delete one of the viewer's own comments on this calendar. Both rules are
   * in the WHERE clause (`author_id = viewer`, workout on `scope.ownerId`'s
   * calendar), so a crafted id for someone else's comment deletes nothing.
   * False when nothing matched.
   */
  async delete(scope: CalendarScope, commentId: string): Promise<boolean> {
    const deleted = await db
      .delete(workoutComments)
      .where(
        and(
          eq(workoutComments.id, commentId),
          eq(workoutComments.authorId, scope.viewerId),
          inArray(
            workoutComments.workoutId,
            db.select({ id: workouts.id }).from(workouts).where(eq(workouts.userId, scope.ownerId)),
          ),
        ),
      )
      .returning({ id: workoutComments.id });
    return deleted.length > 0;
  },

  /**
   * The viewer has read the thread up to now. One statement, only for a
   * workout on this calendar; false otherwise.
   */
  async markRead(scope: CalendarScope, workoutId: string): Promise<boolean> {
    const rows = await db
      .insert(workoutCommentReads)
      .select(
        db
          .select({
            userId: sql`${scope.viewerId}::text`.as("user_id"),
            workoutId: workouts.id,
            lastReadAt: sql`now()`.as("last_read_at"),
          })
          .from(workouts)
          .where(onCalendar(scope, workoutId)),
      )
      .onConflictDoUpdate({
        target: [workoutCommentReads.userId, workoutCommentReads.workoutId],
        set: { lastReadAt: sql`now()` },
      })
      .returning({ workoutId: workoutCommentReads.workoutId });
    return rows.length > 0;
  },

  /**
   * Comment counts and the viewer's unread flags for every workout on this
   * calendar between `from` and `to` (inclusive) that has comments: one
   * grouped query for the whole month, keyed by workout id.
   */
  async summaries(
    scope: CalendarScope,
    from: string,
    to: string,
  ): Promise<Record<string, CommentSummary>> {
    const rows = await db
      .select({
        workoutId: workouts.id,
        commentCount: sql<number>`count(*)::int`,
        unread: sql<boolean>`coalesce(bool_or(
          ${workoutComments.authorId} is distinct from ${scope.viewerId}
          and (${workoutCommentReads.lastReadAt} is null
               or ${workoutComments.createdAt} > ${workoutCommentReads.lastReadAt})
        ), false)`,
      })
      .from(workoutComments)
      .innerJoin(workouts, eq(workouts.id, workoutComments.workoutId))
      .leftJoin(
        workoutCommentReads,
        and(
          eq(workoutCommentReads.workoutId, workouts.id),
          eq(workoutCommentReads.userId, scope.viewerId),
        ),
      )
      .where(
        and(eq(workouts.userId, scope.ownerId), gte(workouts.date, from), lte(workouts.date, to)),
      )
      .groupBy(workouts.id);
    return Object.fromEntries(
      rows.map((r) => [r.workoutId, { commentCount: r.commentCount, unread: r.unread }]),
    );
  },
};
