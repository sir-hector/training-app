import { appOrigin } from "@/lib/app-origin";
import { feedForToken } from "@/lib/calendar-feed";

/**
 * A user's private calendar feed (iCal). Public by design: the proxy only
 * guards `/app`, and calendar apps fetch this without a session. The token
 * in the URL is the only credential, so an unknown or reset token gets a
 * bare 404 that says nothing about why.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ics = await feedForToken(token, { host: new URL(appOrigin()).host });
  if (ics === null) return new Response(null, { status: 404 });

  return new Response(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="training.ics"',
      "Cache-Control": "private, max-age=900",
      "X-Robots-Tag": "noindex",
    },
  });
}
