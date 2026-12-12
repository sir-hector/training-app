import { and, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { coachingInvites, coachingRelationships, users } from "@/db/schema";
import { generateToken, hashToken, isTokenFormat } from "./token";

export { isTokenFormat };

/** How long an invite link stays valid. */
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** The user on the other side of a coaching relationship. */
export type CoachingPerson = { id: string; name: string | null; email: string | null };

export type CoachingRelationshipView = {
  id: string;
  trainer: CoachingPerson;
  student: CoachingPerson;
  startedAt: Date;
  /** Null while active. */
  endedAt: Date | null;
};

export type InviteError = "not_found" | "expired" | "used" | "own_link" | "already_coached";

export type InvitePreview =
  { ok: true; trainer: CoachingPerson; expiresAt: Date } | { ok: false; reason: InviteError };

export type AcceptInviteResult =
  { ok: true; relationship: CoachingRelationshipView } | { ok: false; reason: InviteError };

export type CalendarAccess = "owner" | "trainer" | null;

const trainers = alias(users, "trainer");
const students = alias(users, "student");

const relationshipColumns = {
  id: coachingRelationships.id,
  trainer: { id: trainers.id, name: trainers.name, email: trainers.email },
  student: { id: students.id, name: students.name, email: students.email },
  startedAt: coachingRelationships.startedAt,
  endedAt: coachingRelationships.endedAt,
};

function relationships() {
  return db
    .select(relationshipColumns)
    .from(coachingRelationships)
    .innerJoin(trainers, eq(trainers.id, coachingRelationships.trainerId))
    .innerJoin(students, eq(students.id, coachingRelationships.studentId));
}

/** Postgres unique_violation, raised by the partial index on active students. */
function isUniqueViolation(error: unknown): boolean {
  let e: unknown = error;
  // drizzle wraps driver errors in DrizzleQueryError; the code is on the cause.
  for (let depth = 0; depth < 3 && e && typeof e === "object"; depth++) {
    if ((e as { code?: unknown }).code === "23505") return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Coaching relationships and invite links. **Every function takes the acting
 * user's id first** and only reads or writes what that user is part of; a
 * relationship the caller isn't in behaves as if it doesn't exist.
 */
export const coaching = {
  /** A single-use invite link token, valid for 7 days. Only its hash is stored. */
  async createInvite(trainerId: string): Promise<{ token: string; expiresAt: Date }> {
    const token = generateToken();
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
    await db.insert(coachingInvites).values({ trainerId, tokenHash: hashToken(token), expiresAt });
    return { token, expiresAt };
  },

  /**
   * What accepting `token` would do for `viewerId`, without consuming it:
   * the trainer to show, or why it can't be accepted. Reasons are checked in
   * order: not_found, used, expired, own_link, already_coached.
   */
  async previewInvite(viewerId: string, token: string): Promise<InvitePreview> {
    if (!isTokenFormat(token)) return { ok: false, reason: "not_found" };
    const [invite] = await db
      .select({
        trainer: { id: users.id, name: users.name, email: users.email },
        expiresAt: coachingInvites.expiresAt,
        usedAt: coachingInvites.usedAt,
      })
      .from(coachingInvites)
      .innerJoin(users, eq(users.id, coachingInvites.trainerId))
      .where(eq(coachingInvites.tokenHash, hashToken(token)))
      .limit(1);
    if (!invite) return { ok: false, reason: "not_found" };
    if (invite.usedAt) return { ok: false, reason: "used" };
    if (invite.expiresAt.getTime() <= Date.now()) return { ok: false, reason: "expired" };
    if (invite.trainer.id === viewerId) return { ok: false, reason: "own_link" };
    if (await coaching.activeTrainerOf(viewerId)) return { ok: false, reason: "already_coached" };
    return { ok: true, trainer: invite.trainer, expiresAt: invite.expiresAt };
  },

  /**
   * Accept an invite: mark it used and start the relationship. Both writes
   * are one data-modifying CTE, so they succeed or fail together (neon-http
   * has no interactive transactions). The partial unique index on active
   * students rejects a second trainer, which surfaces as `already_coached`
   * with the invite left unused.
   */
  async acceptInvite(userId: string, token: string): Promise<AcceptInviteResult> {
    if (!isTokenFormat(token)) return { ok: false, reason: "not_found" };
    const claimed = db.$with("claimed").as(
      db
        .update(coachingInvites)
        .set({ usedAt: sql`now()`, usedBy: userId })
        .where(
          and(
            eq(coachingInvites.tokenHash, hashToken(token)),
            isNull(coachingInvites.usedAt),
            sql`${coachingInvites.expiresAt} > now()`,
            sql`${coachingInvites.trainerId} <> ${userId}`,
          ),
        )
        .returning({ trainerId: coachingInvites.trainerId }),
    );
    let inserted: { id: string }[];
    try {
      inserted = await db
        .with(claimed)
        .insert(coachingRelationships)
        .select(
          db
            .select({
              // Same keys, same order as the table definition.
              id: sql`gen_random_uuid()`.as("id"),
              trainerId: claimed.trainerId,
              studentId: sql`${userId}::text`.as("student_id"),
              startedAt: sql`now()`.as("started_at"),
              endedAt: sql`null::timestamptz`.as("ended_at"),
            })
            .from(claimed),
        )
        .returning({ id: coachingRelationships.id });
    } catch (error) {
      if (isUniqueViolation(error)) return { ok: false, reason: "already_coached" };
      throw error;
    }
    if (inserted.length === 0) {
      // Nothing claimed: find out why (someone else may have used it meanwhile).
      const preview = await coaching.previewInvite(userId, token);
      return preview.ok ? { ok: false, reason: "used" } : preview;
    }
    const [relationship] = await relationships().where(
      eq(coachingRelationships.id, inserted[0].id),
    );
    return { ok: true, relationship };
  },

  /** The student's active coaching relationship, or null. */
  async activeTrainerOf(studentId: string): Promise<CoachingRelationshipView | null> {
    const [row] = await relationships()
      .where(
        and(eq(coachingRelationships.studentId, studentId), isNull(coachingRelationships.endedAt)),
      )
      .limit(1);
    return row ?? null;
  },

  /** The trainer's active students, oldest relationship first. */
  async studentsOf(trainerId: string): Promise<CoachingRelationshipView[]> {
    return relationships()
      .where(
        and(eq(coachingRelationships.trainerId, trainerId), isNull(coachingRelationships.endedAt)),
      )
      .orderBy(coachingRelationships.startedAt, coachingRelationships.id);
  },

  /**
   * End an active relationship the user is on either side of. One UPDATE
   * scoped to the caller; returns false when there's nothing to end (already
   * ended, unknown, or not the caller's).
   */
  async endRelationship(userId: string, relationshipId: string): Promise<boolean> {
    const rows = await db
      .update(coachingRelationships)
      .set({ endedAt: sql`now()` })
      .where(
        and(
          eq(coachingRelationships.id, relationshipId),
          isNull(coachingRelationships.endedAt),
          or(
            eq(coachingRelationships.trainerId, userId),
            eq(coachingRelationships.studentId, userId),
          ),
        ),
      )
      .returning({ id: coachingRelationships.id });
    return rows.length > 0;
  },

  /** Ended relationships the user was part of, on either side, most recent first. */
  async history(userId: string): Promise<CoachingRelationshipView[]> {
    return relationships()
      .where(
        and(
          isNotNull(coachingRelationships.endedAt),
          or(
            eq(coachingRelationships.trainerId, userId),
            eq(coachingRelationships.studentId, userId),
          ),
        ),
      )
      .orderBy(desc(coachingRelationships.endedAt), desc(coachingRelationships.id));
  },

  /**
   * What `viewerId` may do with `ownerId`'s calendar: "owner" for their own,
   * "trainer" while an active relationship makes them the owner's trainer,
   * null otherwise. Later slices gate every cross-user read on this.
   */
  async calendarAccess(viewerId: string, ownerId: string): Promise<CalendarAccess> {
    if (viewerId === ownerId) return "owner";
    const [row] = await db
      .select({ id: coachingRelationships.id })
      .from(coachingRelationships)
      .where(
        and(
          eq(coachingRelationships.trainerId, viewerId),
          eq(coachingRelationships.studentId, ownerId),
          isNull(coachingRelationships.endedAt),
        ),
      )
      .limit(1);
    return row ? "trainer" : null;
  },
};

export type Coaching = typeof coaching;
