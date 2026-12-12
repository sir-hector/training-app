import { notFound } from "next/navigation";
import { calendarOwner, resolveCalendar, type CalendarScope } from "@/lib/calendar";
import { displayName } from "@/lib/display-name";

/**
 * Shared by the student pages: the trainer's scope on `studentId` and the
 * student's name. Anything but an active relationship where the viewer is
 * the trainer is a 404, so the URL reveals nothing about other users
 * (including whether the id is the viewer's own).
 */
export async function studentCalendar(
  viewerId: string,
  studentId: string,
): Promise<{ scope: CalendarScope; name: string; basePath: string }> {
  const scope = await resolveCalendar(viewerId, studentId);
  if (scope?.access !== "trainer") notFound();
  const student = await calendarOwner(studentId);
  if (!student) notFound();
  return {
    scope,
    name: displayName(student),
    basePath: `/app/students/${encodeURIComponent(studentId)}`,
  };
}
