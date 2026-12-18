import { and, asc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { db } from "@/db";
import { coachingRelationships, events, type CalendarEvent } from "@/db/schema";
import type { CalendarScope } from "@/lib/calendar";
import type { EventFields } from "./form";

export type { CalendarEvent, EventFields };

/** `user_id = userId AND id = id`. */
function matches(userId: string, id: string) {
  return and(eq(events.userId, userId), eq(events.id, id));
}

/**
 * Data access for events. **Every method takes `userId` first and scopes
 * its statement to it**, like `workoutsRepo`: `userId` is the calendar's
 * owner, so an event id from another calendar matches nothing.
 *
 * Callers go through `calendarEvents`, which decides who may write.
 */
export const eventsRepo = {
  /** The owner's events between `from` and `to` (inclusive), by date then name. */
  listByDateRange(userId: string, from: string, to: string): Promise<CalendarEvent[]> {
    return db
      .select()
      .from(events)
      .where(and(eq(events.userId, userId), gte(events.date, from), lte(events.date, to)))
      .orderBy(asc(events.date), asc(events.name), asc(events.id));
  },

  /** Every event of the owner on `today` or later, nearest first. */
  upcoming(userId: string, today: string): Promise<CalendarEvent[]> {
    return db
      .select()
      .from(events)
      .where(and(eq(events.userId, userId), gte(events.date, today)))
      .orderBy(asc(events.date), asc(events.name), asc(events.id));
  },

  /** Null when the event isn't the owner's. */
  async find(userId: string, id: string): Promise<CalendarEvent | null> {
    const [row] = await db.select().from(events).where(matches(userId, id)).limit(1);
    return row ?? null;
  },

  async create(userId: string, fields: EventFields): Promise<CalendarEvent> {
    const [row] = await db
      .insert(events)
      .values({ userId, ...fields })
      .returning();
    return row;
  },

  /** Null when the event isn't the owner's. */
  async update(userId: string, id: string, fields: EventFields): Promise<CalendarEvent | null> {
    const [row] = await db.update(events).set(fields).where(matches(userId, id)).returning();
    return row ?? null;
  },

  /** False when the event isn't the owner's. */
  async delete(userId: string, id: string): Promise<boolean> {
    const rows = await db.delete(events).where(matches(userId, id)).returning({ id: events.id });
    return rows.length > 0;
  },
};

/**
 * Events seen through a calendar scope. The rule (CONTEXT.md, "Event"):
 *
 * | Action                    | Trainer | Owner |
 * |---------------------------|---------|-------|
 * | See events and countdown  | yes     | yes   |
 * | Add, edit, delete events  | no      | yes   |
 *
 * Writes refuse a trainer's scope before reaching the database, and the
 * repo scopes every statement to the calendar's owner, so a trainer can't
 * change a student's events and nobody else gets a scope at all.
 */
export const calendarEvents = {
  /** The events in the range (the month grid, padding days included). */
  list(scope: CalendarScope, from: string, to: string): Promise<CalendarEvent[]> {
    return eventsRepo.listByDateRange(scope.ownerId, from, to);
  },

  /** Every event on `today` or later, nearest first: the countdown list. */
  upcoming(scope: CalendarScope, today: string): Promise<CalendarEvent[]> {
    return eventsRepo.upcoming(scope.ownerId, today);
  },

  /**
   * One event on this calendar, or null when it is on another (so a trainer
   * can only ever pick their student's events, read-only).
   */
  find(scope: CalendarScope, id: string): Promise<CalendarEvent | null> {
    return eventsRepo.find(scope.ownerId, id);
  },

  /** Null for a trainer: only the owner adds events. */
  async create(scope: CalendarScope, fields: EventFields): Promise<CalendarEvent | null> {
    if (!canEditEvents(scope)) return null;
    return eventsRepo.create(scope.ownerId, fields);
  },

  /** Null for a trainer, or when the event isn't on this calendar. */
  async update(
    scope: CalendarScope,
    id: string,
    fields: EventFields,
  ): Promise<CalendarEvent | null> {
    if (!canEditEvents(scope)) return null;
    return eventsRepo.update(scope.ownerId, id, fields);
  },

  /** False for a trainer, or when the event isn't on this calendar. */
  async delete(scope: CalendarScope, id: string): Promise<boolean> {
    if (!canEditEvents(scope)) return false;
    return eventsRepo.delete(scope.ownerId, id);
  },
};

/** Whether the viewer may add, edit and delete events here: the owner only. */
export function canEditEvents(scope: Pick<CalendarScope, "access">): boolean {
  return scope.access === "owner";
}

/** A student's next event, for the trainer's Students list. */
export type NextEvent = Pick<CalendarEvent, "id" | "date" | "name" | "kind" | "distanceM">;

/**
 * Each active student's next event (on `today` or later), keyed by student
 * id, in one query. Joins the trainer's **active** coaching relationships,
 * so a student who has left (or never was one) is not in the result.
 */
export async function nextEventsOfStudents(
  trainerId: string,
  studentIds: readonly string[],
  today: string,
): Promise<Map<string, NextEvent>> {
  if (studentIds.length === 0) return new Map();
  const rows = await db
    .selectDistinctOn([events.userId], {
      userId: events.userId,
      id: events.id,
      date: events.date,
      name: events.name,
      kind: events.kind,
      distanceM: events.distanceM,
    })
    .from(events)
    .innerJoin(
      coachingRelationships,
      and(
        eq(coachingRelationships.studentId, events.userId),
        eq(coachingRelationships.trainerId, trainerId),
        isNull(coachingRelationships.endedAt),
      ),
    )
    .where(and(inArray(events.userId, [...studentIds]), gte(events.date, today)))
    .orderBy(asc(events.userId), asc(events.date), asc(events.name), asc(events.id));
  return new Map(rows.map(({ userId, ...event }) => [userId, event]));
}

/** An event offered when a plan is applied to end on it. */
export type EventOption = Pick<CalendarEvent, "id" | "date" | "name" | "kind">;

/**
 * Every upcoming event (on `today` or later) of each active student, keyed
 * by student id, nearest first, in one query. Like `nextEventsOfStudents`,
 * it joins the trainer's **active** coaching relationships, so a student
 * who has left (or never was one) is not in the result.
 */
export async function upcomingEventsOfStudents(
  trainerId: string,
  studentIds: readonly string[],
  today: string,
): Promise<Map<string, EventOption[]>> {
  if (studentIds.length === 0) return new Map();
  const rows = await db
    .select({
      userId: events.userId,
      id: events.id,
      date: events.date,
      name: events.name,
      kind: events.kind,
    })
    .from(events)
    .innerJoin(
      coachingRelationships,
      and(
        eq(coachingRelationships.studentId, events.userId),
        eq(coachingRelationships.trainerId, trainerId),
        isNull(coachingRelationships.endedAt),
      ),
    )
    .where(and(inArray(events.userId, [...studentIds]), gte(events.date, today)))
    .orderBy(asc(events.date), asc(events.name), asc(events.id));
  const byStudent = new Map<string, EventOption[]>();
  for (const { userId, ...event } of rows) {
    const list = byStudent.get(userId) ?? [];
    list.push(event);
    byStudent.set(userId, list);
  }
  return byStudent;
}
