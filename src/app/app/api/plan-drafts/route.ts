import * as Sentry from "@sentry/nextjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { auth } from "@/auth";
import { AI_PLAN_MAX_WEEKS, getPlanDraftProvider } from "@/lib/ai";
import { draftPlanFor } from "@/lib/plan-drafts";
import { encodeDraftEvent, type DraftEvent } from "@/lib/plan-drafts/stream";
import { getToday } from "@/lib/today/server";

/**
 * Two drafter calls of up to 90 s each, plus saving. Deployment platforms
 * read this; the self-hosted server has no limit of its own.
 */
export const maxDuration = 240;

const bodySchema = z.object({
  weeks: z.int().min(1).max(AI_PLAN_MAX_WEEKS),
});

/** How often to send a ping while the drafter thinks; well under proxy idle timeouts. */
const PING_MS = 10_000;

/**
 * Draft a plan with AI from the signed-in user's training profile, and save
 * it as their plan. A Route Handler rather than a Server Action: a draft
 * takes up to a few minutes, and Next.js runs Server Actions one at a time,
 * so one would hold up every other action on the page. It streams
 * newline-delimited JSON (`lib/plan-drafts/stream`): the stages as they
 * start, a ping every few seconds, then `done` with the plan's id or `error`.
 *
 * The draft runs to the end even if the browser goes away; the plan then
 * waits in the user's plans.
 */
export async function POST(request: Request) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return Response.json({ error: "You must be signed in." }, { status: 401 });

  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return Response.json({ error: `Pick 1–${AI_PLAN_MAX_WEEKS} weeks.` }, { status: 400 });
  }
  const provider = getPlanDraftProvider();
  if (!provider) {
    return Response.json({ error: "Drafting with AI isn't switched on." }, { status: 404 });
  }
  const today = await getToday();

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (event: DraftEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(encodeDraftEvent(event)));
        } catch {
          // The browser went away; keep drafting.
          open = false;
        }
      };
      const ping = setInterval(() => send({ type: "ping" }), PING_MS);
      try {
        const result = await draftPlanFor(userId, {
          weeks: body.data.weeks,
          today,
          provider,
          onStage: (stage) => send({ type: "stage", stage }),
        });
        if (result.ok) {
          revalidatePath("/app/plans");
          send({ type: "done", planId: result.planId });
        } else {
          send({ type: "error", reason: result.reason, message: result.message });
        }
      } catch (error) {
        Sentry.captureException(error);
        console.error("[plan-drafts] draft failed", error);
        send({ type: "error", reason: "failed", message: "Something went wrong. Try again." });
      } finally {
        clearInterval(ping);
        if (open) controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      // Don't let a proxy buffer the stream.
      "X-Accel-Buffering": "no",
    },
  });
}
