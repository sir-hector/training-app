/**
 * Strava settings, read from the environment on every call so tests can
 * change them. The whole integration is off (no Settings card, routes answer
 * 404) until `STRAVA_CLIENT_ID` is set.
 */

export const DEFAULT_STRAVA_API_BASE = "https://www.strava.com";

function env(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

/** Whether Strava is configured at all; an empty value counts as unset. */
export function isStravaEnabled(): boolean {
  return env("STRAVA_CLIENT_ID") !== undefined;
}

/** Origin of every Strava call (OAuth and API), overridable so tests can stub Strava. */
export function stravaApiBase(): string {
  return (env("STRAVA_API_BASE") ?? DEFAULT_STRAVA_API_BASE).replace(/\/+$/, "");
}

export type StravaCredentials = { clientId: string; clientSecret: string };

/** The app's OAuth credentials; throws when either is missing. */
export function stravaCredentials(): StravaCredentials {
  const clientId = env("STRAVA_CLIENT_ID");
  const clientSecret = env("STRAVA_CLIENT_SECRET");
  if (!clientId || !clientSecret) {
    throw new Error("STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET must both be set.");
  }
  return { clientId, clientSecret };
}

/** The token Strava echoes when validating the webhook subscription, or undefined. */
export function stravaWebhookVerifyToken(): string | undefined {
  return env("STRAVA_WEBHOOK_VERIFY_TOKEN");
}

/** Raw `STRAVA_TOKEN_KEY`; `crypto.ts` validates it. */
export function stravaTokenKey(): string | undefined {
  return env("STRAVA_TOKEN_KEY");
}

/** Secret the OAuth `state` is signed with: the app's `AUTH_SECRET`. */
export function stateSecret(): string {
  const secret = env("AUTH_SECRET");
  if (!secret) throw new Error("AUTH_SECRET must be set to sign the Strava OAuth state.");
  return secret;
}
