"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { CalendarRole } from "@/lib/calendar/assigned";
import type { CommentSummary } from "@/lib/comments";
import type { StravaCalendar } from "@/lib/strava/suggestions";

export type CalendarContextValue = {
  /**
   * Whose calendar this is. Undefined means the viewer's own: forms then
   * send no `owner` field and the actions default to the signed-in user.
   */
  ownerId?: string;
  /** The signed-in user, for "is this workout mine to edit?". */
  viewerId?: string;
  access: CalendarRole;
  /** Where this calendar's pages live, e.g. "/app/students/{id}". */
  basePath: string;
  /** Display names of users who added assigned workouts, by user id. */
  creators: Record<string, string>;
  /** Comment count and the viewer's unread flag, by workout id; absent means no comments. */
  comments: Record<string, CommentSummary>;
  /**
   * Workouts that set a personal record, by id, with the exercises that did
   * (the "PR" badge). Absent means no record.
   */
  records: Record<string, string[]>;
  /**
   * The owner's Strava suggestions and day chips. Only the owner's own
   * calendar page ever fills this (Strava data is theirs alone); everywhere
   * else it stays empty.
   */
  strava: StravaCalendar;
};

/** Today's single-user behaviour: the viewer's own calendar under /app. */
const OWN_CALENDAR: CalendarContextValue = {
  access: "owner",
  basePath: "/app",
  creators: {},
  comments: {},
  records: {},
  strava: { byWorkout: {}, unmatched: {} },
};

const CalendarContext = createContext<CalendarContextValue>(OWN_CALENDAR);

/**
 * Tells the calendar components whose calendar they show and what the
 * viewer may do with it. Without a provider they behave as the viewer's own.
 */
export function CalendarProvider({
  value,
  children,
}: {
  value: Partial<CalendarContextValue>;
  children: ReactNode;
}) {
  return (
    <CalendarContext.Provider value={{ ...OWN_CALENDAR, ...value }}>
      {children}
    </CalendarContext.Provider>
  );
}

export function useCalendar(): CalendarContextValue {
  return useContext(CalendarContext);
}
