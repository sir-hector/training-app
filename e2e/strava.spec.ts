import { randomInt } from "node:crypto";
import { config } from "dotenv";
import { neon } from "@neondatabase/serverless";
import { expect, test, type Page } from "@playwright/test";
import { format } from "date-fns";
import { encryptToken } from "../src/lib/strava/crypto";
import { addDaysIso } from "../src/lib/workout-stats";
import { STRAVA_BASE_URL, STRAVA_E2E_TOKEN_KEY } from "./strava-server";
import {
  E2E_USER2_ID,
  E2E_USER_ID,
  clearTestCoaching,
  clearTestStrava,
  coachSecondUser,
} from "./test-user";

config({ path: [".env.local", ".env"], quiet: true });

const sql = () => neon(process.env.DATABASE_URL!);
const key = Buffer.from(STRAVA_E2E_TOKEN_KEY, "base64");
const today = format(new Date(), "yyyy-MM-dd");
const SECRET_ACTIVITY = "Secret Strava tempo";

// Against a deployed app (E2E_BASE_URL), there is no Strava-enabled server
// unless E2E_STRAVA_BASE_URL names one.
test.skip(
  !!process.env.E2E_BASE_URL && !process.env.E2E_STRAVA_BASE_URL,
  "No Strava-enabled server to test against",
);

test.beforeEach(async () => {
  await clearTestStrava();
  await clearTestCoaching();
});

/**
 * A connection as `/api/strava/callback` would store it, tokens encrypted
 * with the e2e key, plus `activities` imported activities.
 */
async function seedConnection(userId: string, athleteName: string, activities: string[]) {
  const db = sql();
  const athleteId = randomInt(1_000_000, 2_000_000_000);
  await db`insert into strava_connections
    (user_id, athlete_id, athlete_name, access_token, refresh_token, expires_at, scope)
    values (${userId}, ${athleteId}, ${athleteName}, ${encryptToken("e2e-access", key)},
      ${encryptToken("e2e-refresh", key)}, ${new Date(Date.now() + 6 * 60 * 60 * 1000)},
      ${"read,activity:read_all"})`;
  for (const [i, name] of activities.entries()) {
    await db`insert into strava_activities
      (id, user_id, start_date_local, sport_type, name, distance_m, moving_time_s, elapsed_time_s)
      values (${randomInt(1, 2 ** 47)}, ${userId}, ${addDaysIso(today, -i)}, ${"Run"}, ${name},
        ${10_000}, ${3000}, ${3100})`;
  }
  return athleteId;
}

async function stravaRows(userId: string) {
  const db = sql();
  const [{ connections }] =
    await db`select count(*)::int as connections from strava_connections where user_id = ${userId}`;
  const [{ activities }] =
    await db`select count(*)::int as activities from strava_activities where user_id = ${userId}`;
  return { connections, activities };
}

const stravaCard = (page: Page) => page.locator('[data-slot="strava-card"]');

test("the Strava card is hidden while STRAVA_CLIENT_ID is unset", async ({ page }) => {
  await seedConnection(E2E_USER_ID, "E2E Athlete", ["Morning Run"]);
  await page.goto("/app/settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Coach someone" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Strava" })).toHaveCount(0);
  await expect(page.getByText(/strava/i)).toHaveCount(0);
});

test.describe("with Strava configured", () => {
  test.use({ baseURL: STRAVA_BASE_URL });

  test("not connected: the official Connect with Strava button", async ({ page }) => {
    await page.goto("/app/settings");
    await expect(page.getByRole("heading", { name: "Strava" })).toBeVisible();
    const connect = page.getByRole("link", { name: "Connect with Strava" });
    await expect(connect).toBeVisible();
    await expect(connect).toHaveAttribute("href", "/api/strava/connect");
    await expect(stravaCard(page).getByRole("img", { name: "Powered by Strava" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Disconnect" })).toHaveCount(0);
  });

  test("connected: athlete and count; Disconnect deletes everything and brings Connect back", async ({
    page,
  }) => {
    await seedConnection(E2E_USER_ID, "E2E Athlete", ["Morning Run", "Long Run", "Recovery"]);
    await page.goto("/app/settings");

    const card = stravaCard(page);
    await expect(card).toContainText("Connected as E2E Athlete · 3 activities synced");
    await expect(card.getByRole("button", { name: "Sync now" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Connect with Strava" })).toHaveCount(0);

    await card.getByRole("button", { name: "Disconnect" }).click();
    const dialog = page.getByRole("alertdialog", { name: "Disconnect Strava?" });
    await expect(dialog).toBeVisible();
    // Strava is unreachable here (as if it were down): our rows go anyway.
    await dialog.getByRole("button", { name: "Disconnect" }).click();

    await expect(page.getByRole("link", { name: "Connect with Strava" })).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(card).not.toContainText("Connected as");
    expect(await stravaRows(E2E_USER_ID)).toEqual({ connections: 0, activities: 0 });
  });

  test("a trainer sees no Strava data on their student's pages", async ({ page }) => {
    // The e2e user coaches the second user, who has Strava connected.
    await coachSecondUser();
    await seedConnection(E2E_USER2_ID, "E2E Student Athlete", [SECRET_ACTIVITY, "Easy Run"]);

    for (const path of [`/app/students/${E2E_USER2_ID}`, `/app/students/${E2E_USER2_ID}/stats`]) {
      await page.goto(path);
      await expect(page.getByRole("main")).toBeVisible();
      await expect(page.getByText(/E2E Student/).first()).toBeVisible();
      const html = await page.content();
      expect(html).not.toContain(SECRET_ACTIVITY);
      expect(html).not.toContain("E2E Student Athlete");
      await expect(page.getByText(/strava/i)).toHaveCount(0);
    }
  });

  test("works at 375px in dark mode", async ({ browser }) => {
    await seedConnection(E2E_USER_ID, "E2E Athlete With A Rather Long Name", ["Morning Run"]);
    const context = await browser.newContext({
      baseURL: STRAVA_BASE_URL,
      storageState: "e2e/.auth/state.json",
      viewport: { width: 375, height: 812 },
      colorScheme: "dark",
    });
    const page = await context.newPage();
    await page.goto("/app/settings");

    const card = stravaCard(page);
    await expect(card).toContainText("1 activity synced");
    await expect(card.getByRole("button", { name: "Sync now" })).toBeVisible();
    await expect(card.getByRole("button", { name: "Disconnect" })).toBeVisible();
    // The white "Powered by Strava" mark on dark backgrounds.
    const mark = card.getByRole("img", { name: "Powered by Strava" });
    await expect(mark).toBeVisible();
    expect(await mark.evaluate((img: HTMLImageElement) => img.currentSrc)).toContain(
      "powered-by-strava-white.svg",
    );
    // Nothing pushes the page sideways.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await context.close();
  });
});
