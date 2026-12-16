import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { isStravaEnabled } from "@/lib/strava";
import { stravaClient } from "@/lib/strava/client";
import { signState } from "@/lib/strava/state";
import { appOrigin } from "../origin";

/**
 * "Connect with Strava": send the signed-in user to Strava's consent page,
 * with a `state` signed for them that expires in ten minutes. Changes
 * nothing, so a plain link is enough.
 */
export async function GET(request: NextRequest) {
  if (!isStravaEnabled()) return new NextResponse("Not found", { status: 404 });

  const session = await auth();
  const origin = appOrigin(request);
  if (!session?.user?.id) {
    return NextResponse.redirect(new URL("/?callbackUrl=/app/settings", origin));
  }

  const state = signState(session.user.id);
  const url = stravaClient.authorizeUrl(state, `${origin}/api/strava/callback`);
  return NextResponse.redirect(url);
}
