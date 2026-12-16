import { timingSafeEqual } from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { isStravaEnabled, strava } from "@/lib/strava";
import { stravaWebhookVerifyToken } from "@/lib/strava/config";

function sameToken(given: string | null, expected: string): boolean {
  if (given === null) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Strava's subscription check: echo `hub.challenge` when `hub.verify_token`
 * matches `STRAVA_WEBHOOK_VERIFY_TOKEN`
 * (developers.strava.com/docs/webhooks/).
 */
export async function GET(request: NextRequest) {
  const expected = stravaWebhookVerifyToken();
  const params = request.nextUrl.searchParams;
  if (
    !expected ||
    params.get("hub.mode") !== "subscribe" ||
    !sameToken(params.get("hub.verify_token"), expected)
  ) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  return NextResponse.json({ "hub.challenge": params.get("hub.challenge") ?? "" });
}

/**
 * An event from Strava. Strava wants a 200 within two seconds, so the work
 * (which calls Strava back) runs after the response. Events for athletes we
 * don't know are ignored there.
 */
export async function POST(request: NextRequest) {
  if (!isStravaEnabled()) return new NextResponse("Not found", { status: 404 });

  let event: unknown;
  try {
    event = await request.json();
  } catch {
    return new NextResponse("Bad request", { status: 400 });
  }

  after(async () => {
    try {
      await strava.handleWebhookEvent(event);
    } catch (error) {
      console.error("Strava webhook event failed", error);
    }
  });
  return NextResponse.json({ ok: true });
}
