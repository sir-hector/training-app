import type { NextRequest } from "next/server";

/**
 * The public origin for Strava redirects: `AUTH_URL` when set (production,
 * behind Fly's proxy), else the request's own origin (local dev).
 */
export function appOrigin(request: NextRequest): string {
  const url = process.env.AUTH_URL?.trim();
  return url ? new URL(url).origin : request.nextUrl.origin;
}

/** Back to Settings with `?strava=<outcome>`, which the Strava card turns into a message. */
export function settingsUrl(request: NextRequest, outcome: string): URL {
  const url = new URL("/app/settings", appOrigin(request));
  url.searchParams.set("strava", outcome);
  return url;
}
