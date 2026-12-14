import { revalidatePath } from "next/cache";
import type { CalendarScope } from "@/lib/calendar";

/**
 * Refresh every view of the calendar that changed: the owner's own pages
 * and, when a trainer made the change, their view of the student. Shared
 * by the workout and plan actions.
 */
export function revalidateCalendar(scope: CalendarScope): void {
  revalidatePath("/app");
  revalidatePath("/app/stats");
  if (scope.access === "trainer") {
    revalidatePath(`/app/students/${scope.ownerId}`);
    revalidatePath(`/app/students/${scope.ownerId}/stats`);
  }
}
