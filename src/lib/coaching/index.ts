import * as Sentry from "@sentry/nextjs";
import { and, desc, eq, gt, isNotNull, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { coachingInvites, coachingRelationships, coachingRequests, users } from "@/db/schema";
import { afterResponse } from "@/lib/after-response";
import { getNotifier, type CoachingNotifier } from "./notifier";
import { generateToken, hashToken, isTokenFormat } from "./token";

export { isTokenFormat };

/** How many coaching requests a student may send in a rolling 24 h window. */
export const REQUEST_DAILY_LIMIT = 5;
const REQUEST_WINDOW_MS = 24 * 60 * 60 * 1000;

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
  /** Whether the student lets the trainer see their body weight. */
  shareWeight: boolean;
};

export type InviteError = "not_found" | "expired" | "used" | "own_link" | "already_coached";

export type InvitePreview =
  { ok: true; trainer: CoachingPerson; expiresAt: Date } | { ok: false; reason: InviteError };

export type AcceptInviteResult =
  { ok: true; relationship: CoachingRelationshipView } | { ok: false; reason: InviteError };

export type CalendarAccess = "owner" | "trainer" | null;

/** A coaching request as the sender sees it: who it went to, and when. */
export type CoachingRequestView = { id: string; trainerEmail: string; createdAt: Date };

/** A coaching request as the addressee sees it: who is asking, and when. */
export type IncomingRequestView = { id: string; student: CoachingPerson; createdAt: Date };

export type RequestError = "own_email" | "has_trainer" | "rate_limited" | "already_pending";

export type RequestTrainerResult =
  { ok: true; request: CoachingRequestView } | { ok: false; reason: RequestError };

export type AcceptRequestError = "not_found" | "already_coached";

export type AcceptRequestResult =
  { ok: true; relationship: CoachingRelationshipView } | { ok: false; reason: AcceptRequestError };

/** Email addresses are compared case-insensitively; store and compare them lowercased. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

const trainers = alias(users, "trainer");
const students = alias(users, "student");

const relationshipColumns = {
  id: coachingRelationships.id,
  trainer: { id: trainers.id, name: trainers.name, email: trainers.email },
  student: { id: students.id, name: students.name, email: students.email },
  startedAt: coachingRelationships.startedAt,
  endedAt: coachingRelationships.endedAt,
  shareWeight: coachingRelationships.shareWeight,
};

function relationships() {
  return db
    .select(relationshipColumns)
    .from(coachingRelationships)
    .innerJoin(trainers, eq(trainers.id, coachingRelationships.trainerId))
    .innerJoin(students, eq(students.id, coachingRelationships.studentId));
}

/** The addressee of a request: the signed-in user's email, lowercased, in SQL. */
function emailOf(userId: string) {
  return sql`(select lower(${users.email}) from ${users} where ${users.id} = ${userId})`;
}

const requestColumns = {
  id: coachingRequests.id,
  trainerEmail: coachingRequests.trainerEmail,
  createdAt: coachingRequests.createdAt,
};

async function person(userId: string): Promise<CoachingPerson | null> {
  const [row] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row ?? null;
}

/**
 * Tell the notifier once the response is out, so sending neither delays the
 * action nor changes what its caller sees (the sender of a request can't
 * time it to learn anything about the address). A failing sender never fails
 * the write it follows; it is logged and reported to Sentry.
 */
function notify(send: (notifier: CoachingNotifier) => Promise<void>): Promise<void> {
  return afterResponse(async () => {
    try {
      await send(getNotifier());
    } catch (error) {
      console.error("Coaching notifier failed", error);
      Sentry.captureException(error);
    }
  });
}

/** Postgres unique_violation, raised by the partial indexes on active students and pending requests. */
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
              shareWeight: sql`false`.as("share_weight"),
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

  /**
   * Let (or stop letting) the trainer see the student's body weight. One
   * UPDATE scoped to the **student** of an **active** relationship: the
   * trainer can't grant it to themselves, and an ended relationship can't be
   * changed. `not_found` covers everything that didn't match.
   */
  async setShareWeight(
    studentId: string,
    relationshipId: string,
    value: boolean,
  ): Promise<{ ok: true } | { ok: false; reason: "not_found" }> {
    const rows = await db
      .update(coachingRelationships)
      .set({ shareWeight: value })
      .where(
        and(
          eq(coachingRelationships.id, relationshipId),
          eq(coachingRelationships.studentId, studentId),
          isNull(coachingRelationships.endedAt),
        ),
      )
      .returning({ id: coachingRelationships.id });
    return rows.length > 0 ? { ok: true } : { ok: false, reason: "not_found" };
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
   * Ask the owner of `email` to become the student's trainer. Never looks up
   * whether an account exists for `email`: the sender must not be able to
   * tell. Reasons are checked in order: own_email, has_trainer,
   * already_pending, rate_limited. The limit counts every request of the
   * last 24 h whatever its status, so cancel-and-resend can't bypass it.
   */
  async requestTrainer(studentId: string, email: string): Promise<RequestTrainerResult> {
    const trainerEmail = normalizeEmail(email);
    const student = await person(studentId);
    if (!student) throw new Error("Unknown user");
    if (student.email && normalizeEmail(student.email) === trainerEmail) {
      return { ok: false, reason: "own_email" };
    }
    if (await coaching.activeTrainerOf(studentId)) return { ok: false, reason: "has_trainer" };
    if (await coaching.pendingRequestOf(studentId)) return { ok: false, reason: "already_pending" };
    const [{ recent }] = await db
      .select({ recent: sql<number>`count(*)::int` })
      .from(coachingRequests)
      .where(
        and(
          eq(coachingRequests.studentId, studentId),
          gt(coachingRequests.createdAt, new Date(Date.now() - REQUEST_WINDOW_MS)),
        ),
      );
    if (recent >= REQUEST_DAILY_LIMIT) return { ok: false, reason: "rate_limited" };

    let request: CoachingRequestView;
    try {
      [request] = await db
        .insert(coachingRequests)
        .values({ studentId, trainerEmail })
        .returning(requestColumns);
    } catch (error) {
      // Two requests raced; the partial unique index kept one.
      if (isUniqueViolation(error)) return { ok: false, reason: "already_pending" };
      throw error;
    }
    await notify((n) => n.requestSent({ request, student }));
    return { ok: true, request };
  },

  /** The student's pending request, or null. */
  async pendingRequestOf(studentId: string): Promise<CoachingRequestView | null> {
    const [row] = await db
      .select(requestColumns)
      .from(coachingRequests)
      .where(and(eq(coachingRequests.studentId, studentId), eq(coachingRequests.status, "pending")))
      .limit(1);
    return row ?? null;
  },

  /**
   * Withdraw a pending request. One UPDATE scoped to the sender; false when
   * there's nothing to cancel (decided, unknown, or not the caller's).
   */
  async cancelRequest(studentId: string, requestId: string): Promise<boolean> {
    const rows = await db
      .update(coachingRequests)
      .set({ status: "cancelled", decidedAt: sql`now()` })
      .where(
        and(
          eq(coachingRequests.id, requestId),
          eq(coachingRequests.studentId, studentId),
          eq(coachingRequests.status, "pending"),
        ),
      )
      .returning({ id: coachingRequests.id });
    return rows.length > 0;
  },

  /**
   * Pending requests addressed to the user's email, oldest first. Matched at
   * view time, so a request sent before the user signed up shows up once
   * they sign in with that address.
   */
  async requestsFor(trainerId: string): Promise<IncomingRequestView[]> {
    return db
      .select({
        id: coachingRequests.id,
        student: { id: students.id, name: students.name, email: students.email },
        createdAt: coachingRequests.createdAt,
      })
      .from(coachingRequests)
      .innerJoin(students, eq(students.id, coachingRequests.studentId))
      .where(
        and(
          eq(coachingRequests.status, "pending"),
          eq(coachingRequests.trainerEmail, emailOf(trainerId)),
        ),
      )
      .orderBy(coachingRequests.createdAt, coachingRequests.id);
  },

  /** How many pending requests are addressed to the user; for the nav badge. */
  async pendingRequestCount(trainerId: string): Promise<number> {
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(coachingRequests)
      .where(
        and(
          eq(coachingRequests.status, "pending"),
          eq(coachingRequests.trainerEmail, emailOf(trainerId)),
        ),
      );
    return count;
  },

  /**
   * Accept a request addressed to the user: mark it accepted and start the
   * relationship, as one data-modifying CTE (see `acceptInvite`). A student
   * who got a trainer meanwhile trips the partial unique index, which
   * surfaces as `already_coached` with the request left pending. A request
   * that isn't pending, or isn't addressed to the caller, is `not_found`.
   */
  async acceptRequest(trainerId: string, requestId: string): Promise<AcceptRequestResult> {
    const claimed = db.$with("claimed").as(
      db
        .update(coachingRequests)
        .set({ status: "accepted", decidedAt: sql`now()` })
        .where(
          and(
            eq(coachingRequests.id, requestId),
            eq(coachingRequests.status, "pending"),
            eq(coachingRequests.trainerEmail, emailOf(trainerId)),
            sql`${coachingRequests.studentId} <> ${trainerId}`,
          ),
        )
        .returning({ studentId: coachingRequests.studentId }),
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
              trainerId: sql`${trainerId}::text`.as("trainer_id"),
              studentId: claimed.studentId,
              startedAt: sql`now()`.as("started_at"),
              endedAt: sql`null::timestamptz`.as("ended_at"),
              shareWeight: sql`false`.as("share_weight"),
            })
            .from(claimed),
        )
        .returning({ id: coachingRelationships.id });
    } catch (error) {
      if (isUniqueViolation(error)) return { ok: false, reason: "already_coached" };
      throw error;
    }
    if (inserted.length === 0) return { ok: false, reason: "not_found" };
    const [relationship] = await relationships().where(
      eq(coachingRelationships.id, inserted[0].id),
    );
    await notify(async (n) => {
      const [request] = await db
        .select(requestColumns)
        .from(coachingRequests)
        .where(eq(coachingRequests.id, requestId));
      await n.requestAccepted({
        request,
        student: relationship.student,
        trainer: relationship.trainer,
      });
    });
    return { ok: true, relationship };
  },

  /**
   * Decline a request addressed to the user. One UPDATE scoped to the
   * addressee; false when there's nothing to decline.
   */
  async declineRequest(trainerId: string, requestId: string): Promise<boolean> {
    const [declined] = await db
      .update(coachingRequests)
      .set({ status: "declined", decidedAt: sql`now()` })
      .where(
        and(
          eq(coachingRequests.id, requestId),
          eq(coachingRequests.status, "pending"),
          eq(coachingRequests.trainerEmail, emailOf(trainerId)),
        ),
      )
      .returning({ ...requestColumns, studentId: coachingRequests.studentId });
    if (!declined) return false;
    await notify(async (n) => {
      const [student, trainer] = await Promise.all([person(declined.studentId), person(trainerId)]);
      if (!student || !trainer) return;
      const request = {
        id: declined.id,
        trainerEmail: declined.trainerEmail,
        createdAt: declined.createdAt,
      };
      await n.requestDeclined({ request, student, trainer });
    });
    return true;
  },

  /** Whether `studentId` shares body weight with `trainerId` through an active relationship. */
  async weightSharedWith(trainerId: string, studentId: string): Promise<boolean> {
    const [row] = await db
      .select({ shareWeight: coachingRelationships.shareWeight })
      .from(coachingRelationships)
      .where(
        and(
          eq(coachingRelationships.trainerId, trainerId),
          eq(coachingRelationships.studentId, studentId),
          isNull(coachingRelationships.endedAt),
        ),
      )
      .limit(1);
    return row?.shareWeight ?? false;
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
