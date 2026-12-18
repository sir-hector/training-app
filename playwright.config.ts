import { defineConfig, devices } from "@playwright/test";
import { STRAVA_BASE_URL, STRAVA_E2E_ENV, STRAVA_PORT } from "./e2e/strava-server";

const PORT = Number(process.env.E2E_PORT ?? 3000);
const baseURL = process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`;
const isCI = !!process.env.CI;

/** `npm run start` in CI (the built bundle), `npm run dev` locally. */
const serve = (port: number) =>
  isCI ? `npm run start -- -p ${port}` : `npm run dev -- -p ${port}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: isCI ? 1 : 0,
  forbidOnly: isCI,
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : "list",
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  use: {
    baseURL,
    storageState: "e2e/.auth/state.json",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    // The golden path must also work on a phone-sized screen.
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  // CI builds and serves the production bundle. Locally, reuse `npm run dev`.
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : [
        {
          // Pass the port explicitly so parallel checkouts (git worktrees) can
          // each run their own server via E2E_PORT without reusing another's.
          command: serve(PORT),
          url: baseURL,
          reuseExistingServer: !isCI,
          timeout: 120_000,
          // Empty wins over .env.local, so Strava stays off here. AI drafts use
          // the deterministic fake, even with a GEMINI_API_KEY in .env.local.
          env: { STRAVA_CLIENT_ID: "", AI_PROVIDER: "fake" },
        },
        {
          command: serve(STRAVA_PORT),
          // Strava turned on, for e2e/strava.spec.ts.
          url: STRAVA_BASE_URL,
          reuseExistingServer: !isCI,
          timeout: 120_000,
          env: {
            ...STRAVA_E2E_ENV,
            // Two `next dev` servers can't share a build directory.
            ...(isCI ? {} : { NEXT_DIST_DIR: ".next-e2e-strava" }),
          },
        },
      ],
});
