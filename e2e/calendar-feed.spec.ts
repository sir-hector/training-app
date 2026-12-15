import { config } from "dotenv";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import {
  E2E_USER2_ID,
  clearTestCalendarFeed,
  clearTestCoaching,
  clearTestWorkouts,
  coachSecondUser,
  seedTestWorkout,
} from "./test-user";

config({ path: [".env.local", ".env"], quiet: true });

test.beforeEach(async () => {
  await clearTestCalendarFeed();
  await clearTestWorkouts();
  await clearTestCoaching();
});

const FEED_PATH = /\/api\/calendar\/[A-Za-z0-9_-]{43}$/;

type VEvent = Record<string, string>;

/**
 * Just enough of RFC 5545 to check the feed: CRLF lines, unfolded, one
 * VCALENDAR holding VEVENTs. Property parameters (`;VALUE=DATE`) are kept in
 * the name. Throws on anything malformed.
 */
function parseICal(body: string): VEvent[] {
  if (!body.endsWith("\r\n")) throw new Error("iCal must end with CRLF");
  if (/(?<!\r)\n/.test(body)) throw new Error("bare LF in iCal");
  const lines = body
    .replace(/\r\n[ \t]/g, "")
    .split("\r\n")
    .slice(0, -1);
  if (lines[0] !== "BEGIN:VCALENDAR" || lines.at(-1) !== "END:VCALENDAR") {
    throw new Error("not a VCALENDAR");
  }
  const events: VEvent[] = [];
  let current: VEvent | null = null;
  for (const line of lines.slice(1, -1)) {
    const colon = line.indexOf(":");
    if (colon <= 0) throw new Error(`malformed line: ${line}`);
    const [name, value] = [line.slice(0, colon), line.slice(colon + 1)];
    if (line === "BEGIN:VEVENT") current = {};
    else if (line === "END:VEVENT") {
      if (!current?.UID || !current["DTSTART;VALUE=DATE"]) throw new Error("incomplete VEVENT");
      events.push(current);
      current = null;
    } else if (current) current[name] = value;
  }
  return events;
}

/** Fetch a feed the way a calendar app does; `request` should carry no session. */
async function fetchFeed(request: APIRequestContext, url: string) {
  return request.get(new URL(url).pathname);
}

async function createLink(page: Page): Promise<string> {
  await page.goto("/app/settings");
  const section = page.getByRole("region", { name: "Calendar subscription" });
  await section.getByRole("button", { name: "Create link" }).click();
  const link = section.getByRole("textbox", { name: "Calendar link" });
  await expect(link).toBeVisible();
  const url = await link.inputValue();
  expect(url).toMatch(FEED_PATH);
  return url;
}

test("create a calendar link, subscribe, reset, turn off", async ({
  page,
  playwright,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const today = new Date().toISOString().slice(0, 10);
  const workoutId = await seedTestWorkout({ date: today, type: "tempo", notes: "3 × 10 min" });
  // A workout on the user's student's calendar must not reach the user's own feed.
  await coachSecondUser();
  const studentWorkoutId = await seedTestWorkout({
    date: today,
    type: "run",
    userId: E2E_USER2_ID,
  });

  const url = await createLink(page);
  expect(url.startsWith(baseURL!)).toBe(true);
  const section = page.getByRole("region", { name: "Calendar subscription" });
  await expect(section.getByText("shown only once")).toBeVisible();
  const webcal = url.replace(/^https?:/, "webcal:");
  await expect(section.getByRole("link", { name: "Apple Calendar / Outlook" })).toHaveAttribute(
    "href",
    webcal,
  );
  await expect(section.getByRole("link", { name: "Add to Google Calendar" })).toHaveAttribute(
    "href",
    `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`,
  );

  // A calendar app fetches it without a session.
  const anonymous = await playwright.request.newContext({ baseURL });
  const res = await fetchFeed(anonymous, url);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("text/calendar; charset=utf-8");
  expect(res.headers()["cache-control"]).toContain("private");
  const events = parseICal(await res.text());
  const event = events.find((e) => e.UID.startsWith(`${workoutId}@`));
  expect(event).toBeDefined();
  expect(event!.SUMMARY).toBe("Tempo");
  expect(event!.DESCRIPTION).toBe("3 × 10 min");
  expect(event!["DTSTART;VALUE=DATE"]).toBe(today.replaceAll("-", ""));
  expect(events.some((e) => e.UID.startsWith(`${studentWorkoutId}@`))).toBe(false);

  // Reloaded, the link isn't shown again; the card offers reset and turn off.
  await page.reload();
  await expect(section.getByText("Your calendar link is on.")).toBeVisible();
  await expect(section.getByRole("textbox", { name: "Calendar link" })).toHaveCount(0);

  // Reset: a new link, and the old one 404s right away.
  await section.getByRole("button", { name: "Reset link" }).click();
  await page
    .getByRole("alertdialog", { name: "Reset your calendar link?" })
    .getByRole("button", { name: "Reset link" })
    .click();
  const fresh = section.getByRole("textbox", { name: "Calendar link" });
  await expect(fresh).not.toHaveValue(url);
  const freshUrl = await fresh.inputValue();
  expect(freshUrl).toMatch(FEED_PATH);
  const gone = await fetchFeed(anonymous, url);
  expect(gone.status()).toBe(404);
  expect(await gone.text()).toBe("");
  expect((await fetchFeed(anonymous, freshUrl)).status()).toBe(200);

  // Turn off: the link 404s and the card is back to "Create link".
  await section.getByRole("button", { name: "Turn off" }).click();
  await page
    .getByRole("alertdialog", { name: "Turn off your calendar link?" })
    .getByRole("button", { name: "Turn off" })
    .click();
  await expect(section.getByRole("button", { name: "Create link" })).toBeVisible();
  await expect(section.getByRole("textbox", { name: "Calendar link" })).toHaveCount(0);
  expect((await fetchFeed(anonymous, freshUrl)).status()).toBe(404);
  await anonymous.dispose();
});

test("an unknown or malformed feed token is a bare 404", async ({ request }) => {
  for (const token of ["A".repeat(43), "nope"]) {
    const res = await request.get(`/api/calendar/${token}`);
    expect(res.status()).toBe(404);
    expect(await res.text()).toBe("");
  }
});

test("the card fits a 375px screen in dark mode", async ({ browser, baseURL }) => {
  const context = await browser.newContext({
    storageState: "e2e/.auth/state.json",
    viewport: { width: 375, height: 812 },
    colorScheme: "dark",
    baseURL,
  });
  const page = await context.newPage();
  await createLink(page);
  const section = page.getByRole("region", { name: "Calendar subscription" });
  await expect(section.getByRole("link", { name: "Add to Google Calendar" })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  await context.close();
});
