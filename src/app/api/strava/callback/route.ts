import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { grantsActivityRead, isStravaEnabled, strava } from "@/lib/strava";
import { verifyState } from "@/lib/strava/state";
import { appOrigin, settingsUrl } from "../origin";

/**
 * Strava sends the browser back here after the consent page. Only a state
 * signed for the signed-in user in the last ten minutes is accepted, so a
 * callback link made by someone else can't attach their Strava account to
 * this user. Imports the last 30 days, then returns to Settings.
 */
export async function GET(request: NextRequest) {
  if (!isStravaEnabled()) return new NextResponse("Not found", { status: 404 });

  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return NextResponse.redirect(new URL("/?callbackUrl=/app/settings", appOrigin(request)));
  }

  const params = request.nextUrl.searchParams;
  if (!verifyState(params.get("state"), userId)) {
    return NextResponse.redirect(settingsUrl(request, "expired"));
  }
  if (params.get("error")) return NextResponse.redirect(settingsUrl(request, "denied"));

  const code = params.get("code");
  const scope = params.get("scope") ?? "";
  if (!code) return NextResponse.redirect(settingsUrl(request, "failed"));
  if (!grantsActivityRead(scope)) return NextResponse.redirect(settingsUrl(request, "scope"));

  let imported: number | null;
  try {
    ({ imported } = await strava.connect(userId, code, scope));
  } catch (error) {
    console.error("Strava connect failed", error);
    return NextResponse.redirect(settingsUrl(request, "failed"));
  }
  return NextResponse.redirect(settingsUrl(request, imported === null ? "partial" : "connected"));
}
