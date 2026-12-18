import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { events, trainingProfiles } from "@/db/schema";
import { resolveCalendar, type CalendarScope } from "@/lib/calendar";
import { parseStoredProfile, type TrainingProfile } from "./schema";

export type { TrainingProfile };

/** Where the owner is with the questionnaire; null before they first finish or skip it. */
export type ProfileStatus = {
  completed: boolean;
  reminderDismissed: boolean;
};

/** The race a goal links to, as far as a reader needs it. */
export type GoalEvent = { id: string; name: string; date: string; distanceM: number | null };

/** A training profile as read: the answers, and the event the goal links to. */
export type TrainingProfileRecord = {
  profile: TrainingProfile;
  /** Null when the goal links no event, or the event has since been deleted. */
  goalEvent: GoalEvent | null;
  completedAt: Date;
  updatedAt: Date;
};

export type SaveProfileResult =
  { ok: true } | { ok: false; reason: "not_owner" | "event_not_found" };

/**
 * Data access for training profiles. **Every method takes `userId` first
 * and scopes its statement to it**: it's the profile's owner.
 *
 * Callers that read on someone's behalf go through `trainingProfileOf` /
 * `calendarTrainingProfile`, which decide who may read and write.
 */
export const trainingProfilesRepo = {
  /** Null when the user has neither finished nor skipped the questionnaire. */
  async status(userId: string): Promise<ProfileStatus | null> {
    const [row] = await db
      .select({
        completedAt: trainingProfiles.completedAt,
        reminderDismissedAt: trainingProfiles.reminderDismissedAt,
      })
      .from(trainingProfiles)
      .where(eq(trainingProfiles.userId, userId));
    if (!row) return null;
    return {
      completed: row.completedAt !== null,
      reminderDismissed: row.reminderDismissedAt !== null,
    };
  },

  /** The finished profile, or null (none yet, or no longer valid). */
  async get(userId: string): Promise<TrainingProfileRecord | null> {
    const [row] = await db
      .select({
        profile: trainingProfiles.profile,
        completedAt: trainingProfiles.completedAt,
        updatedAt: trainingProfiles.updatedAt,
        event: { id: events.id, name: events.name, date: events.date, distanceM: events.distanceM },
      })
      .from(trainingProfiles)
      // Only the owner's own event: a stale id or someone else's matches nothing.
      .leftJoin(
        events,
        and(
          eq(events.userId, trainingProfiles.userId),
          sql`${events.id}::text = ${trainingProfiles.profile}->'goal'->>'eventId'`,
        ),
      )
      .where(eq(trainingProfiles.userId, userId));
    if (!row?.completedAt) return null;
    const profile = parseStoredProfile(row.profile);
    if (!profile) return null;
    const goalEvent = row.event?.id ? row.event : null;
    return {
      // A deleted event leaves no dangling link behind.
      profile: { ...profile, goal: { ...profile.goal, eventId: goalEvent?.id ?? null } },
      goalEvent,
      completedAt: row.completedAt,
      updatedAt: row.updatedAt,
    };
  },

  /**
   * Save a finished profile and mark the questionnaire done (keeping the
   * first completion time). Refuses an event that isn't the owner's.
   */
  async save(userId: string, profile: TrainingProfile): Promise<SaveProfileResult> {
    const eventId = profile.goal.eventId;
    if (eventId !== null) {
      const [event] = await db
        .select({ id: events.id })
        .from(events)
        .where(and(eq(events.userId, userId), eq(events.id, eventId)));
      if (!event) return { ok: false, reason: "event_not_found" };
    }
    await db
      .insert(trainingProfiles)
      .values({ userId, profile, completedAt: new Date() })
      .onConflictDoUpdate({
        target: trainingProfiles.userId,
        set: {
          profile,
          completedAt: sql`coalesce(${trainingProfiles.completedAt}, now())`,
          updatedAt: new Date(),
        },
      });
    return { ok: true };
  },

  /** The user skipped the questionnaire: from now on the calendar reminds them instead. */
  async skip(userId: string): Promise<void> {
    await db.insert(trainingProfiles).values({ userId }).onConflictDoNothing();
  },

  /** Hide the calendar's reminder for good. */
  async dismissReminder(userId: string): Promise<void> {
    const now = new Date();
    await db
      .insert(trainingProfiles)
      .values({ userId, reminderDismissedAt: now })
      .onConflictDoUpdate({
        target: trainingProfiles.userId,
        set: { reminderDismissedAt: now },
      });
  },
};

/**
 * Training profiles seen through a calendar scope. The rule (CONTEXT.md,
 * "Training profile"):
 *
 * | Action               | Active trainer | Owner |
 * |----------------------|----------------|-------|
 * | See the profile      | yes            | yes   |
 * | Fill in, edit, skip  | no             | yes   |
 *
 * Nobody else gets a scope at all (`resolveCalendar`), so an ended trainer
 * or a bystander reads nothing.
 */
export const calendarTrainingProfile = {
  read(scope: CalendarScope): Promise<TrainingProfileRecord | null> {
    return trainingProfilesRepo.get(scope.ownerId);
  },

  /** Refuses a trainer: only the owner fills in their profile. */
  async save(scope: CalendarScope, profile: TrainingProfile): Promise<SaveProfileResult> {
    if (scope.access !== "owner") return { ok: false, reason: "not_owner" };
    return trainingProfilesRepo.save(scope.ownerId, profile);
  },
};

/** `ownerId`'s profile as `viewerId` may see it: null without access or without a profile. */
export async function trainingProfileOf(
  viewerId: string,
  ownerId: string,
): Promise<TrainingProfileRecord | null> {
  const scope = await resolveCalendar(viewerId, ownerId);
  if (!scope) return null;
  return calendarTrainingProfile.read(scope);
}
