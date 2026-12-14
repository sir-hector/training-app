/**
 * Pure helpers shared by server and client code. Kept apart from `./index`,
 * which imports the database and must never reach a client bundle.
 */

/** What a viewer may do with a calendar: their own, or a student's. */
export type CalendarRole = "owner" | "trainer";

/** Whether `workout` was added by someone other than the calendar's owner. */
export function isAssigned(workout: { userId: string; createdBy: string | null }): boolean {
  return workout.createdBy !== null && workout.createdBy !== workout.userId;
}
