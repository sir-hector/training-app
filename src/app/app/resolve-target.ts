import { z } from "zod";
import { resolveCalendar, type CalendarScope } from "@/lib/calendar";

/** User ids are text (uuids and the e2e ids); bound the length, nothing else. */
const ownerIdSchema = z.string().min(1).max(255);

/**
 * The calendar a workout action or route targets: the viewer's own unless
 * the request names another owner, in which case the viewer must be that
 * owner's trainer. Null means "not found", never "forbidden" (ADR 0001).
 *
 * Not in `actions.ts`: every export of a "use server" file is a callable
 * Server Action, and this must only ever run behind `auth()`.
 */
export async function resolveTarget(
  viewerId: string,
  owner: unknown,
): Promise<CalendarScope | null> {
  if (owner === null || owner === undefined || owner === "") {
    return { viewerId, ownerId: viewerId, access: "owner" };
  }
  const parsed = ownerIdSchema.safeParse(owner);
  if (!parsed.success) return null;
  return resolveCalendar(viewerId, parsed.data);
}
