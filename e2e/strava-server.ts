/**
 * The second e2e server, with Strava turned on (see playwright.config.ts).
 * The main server runs with Strava off, like production before the Strava
 * app exists. The values are fakes: `strava.spec.ts` seeds rows straight
 * into the database and never reaches Strava, whose base URL points at a
 * closed port.
 */
const mainPort = Number(process.env.E2E_PORT ?? 3000);

export const STRAVA_PORT = Number(process.env.E2E_STRAVA_PORT ?? mainPort + 100);
export const STRAVA_BASE_URL = process.env.E2E_STRAVA_BASE_URL ?? `http://localhost:${STRAVA_PORT}`;

/** 32 zero bytes: a valid key shape, guarding nothing real. */
export const STRAVA_E2E_TOKEN_KEY = Buffer.alloc(32).toString("base64");

export const STRAVA_E2E_ENV = {
  STRAVA_CLIENT_ID: "e2e-client-id",
  STRAVA_CLIENT_SECRET: "e2e-client-secret",
  STRAVA_TOKEN_KEY: STRAVA_E2E_TOKEN_KEY,
  STRAVA_WEBHOOK_VERIFY_TOKEN: "e2e-verify-token",
  STRAVA_API_BASE: "http://127.0.0.1:9",
};
