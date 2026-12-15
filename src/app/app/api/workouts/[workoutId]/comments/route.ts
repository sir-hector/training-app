import { z } from "zod";
import { auth } from "@/auth";
import { calendarComments } from "@/lib/calendar";
import { resolveTarget } from "@/app/app/resolve-target";

const bodySchema = z.object({
  /** Whose calendar; omitted for the viewer's own. */
  owner: z.string().optional(),
});

function notFound() {
  return Response.json({ error: "Workout not found." }, { status: 404 });
}

/**
 * Open a workout's comment thread: returns it, oldest first, and marks it
 * read for the viewer. A Route Handler rather than a Server Action because
 * Next.js runs Server Actions one at a time: loading the thread as one
 * would hold up "Mark as done" and friends while the dialog opens.
 *
 * POST, not GET, since it writes the read marker. The calendar goes through
 * `resolveTarget` → `resolveCalendar`; anything the viewer can't see is a
 * 404, the same as a workout that doesn't exist.
 */
export async function POST(request: Request, ctx: { params: Promise<{ workoutId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) {
    return Response.json({ error: "You must be signed in." }, { status: 401 });
  }
  const { workoutId } = await ctx.params;
  const id = z.uuid().safeParse(workoutId);
  const body = bodySchema.safeParse(await request.json().catch(() => ({})));
  if (!id.success || !body.success) return notFound();

  const scope = await resolveTarget(session.user.id, body.data.owner);
  if (!scope) return notFound();
  const comments = await calendarComments.list(scope, id.data);
  if (!comments) return notFound();
  await calendarComments.markRead(scope, id.data);
  return Response.json({ comments }, { headers: { "Cache-Control": "no-store" } });
}
