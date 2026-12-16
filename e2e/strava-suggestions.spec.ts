import { randomInt } from "node:crypto";
import { config } from "dotenv";
import { neon } from "@neondatabase/serverless";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { STRAVA_BASE_URL } from "./strava-server";
import {
  E2E_USER2_ID,
  E2E_USER_ID,
  clearTestCoaching,
  clearTestStrava,
  clearTestWorkouts,
  coachSecondUser,
  createSecondUserSession,
  seedTestWorkout,
  sessionStorageState,
} from "./test-user";

config({ path: [".env.local", ".env"], quiet: true });

// Far from "now" and from the other specs' months so the grid is stable.
const MONTH = "2033-03";
const DAY = "2033-03-16";
const STUDENT_PATH = `/app/students/${E2E_USER2_ID}`;

// Suggestions need the Strava-enabled server (see playwright.config.ts).
test.skip(
  !!process.env.E2E_BASE_URL && !process.env.E2E_STRAVA_BASE_URL,
  "No Strava-enabled server to test against",
);
test.use({ baseURL: STRAVA_BASE_URL });

test.beforeEach(async () => {
  await clearTestStrava();
  await clearTestWorkouts();
  await clearTestCoaching();
});

const sql = () => neon(process.env.DATABASE_URL!);

/** An imported activity, as the Strava sync stores it. */
async function seedActivity(input: {
  userId?: string;
  name: string;
  sportType?: string;
  distanceM: number;
  movingTimeS: number;
  workoutId?: string;
}): Promise<number> {
  const id = randomInt(1, 2 ** 47);
  await sql()`insert into strava_activities
    (id, user_id, start_date_local, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
      workout_id)
    values (${id}, ${input.userId ?? E2E_USER_ID}, ${DAY}, ${input.sportType ?? "Run"},
      ${input.name}, ${input.distanceM}, ${input.movingTimeS}, ${input.movingTimeS + 60},
      ${input.workoutId ?? null})`;
  return id;
}

async function workoutRow(id: string) {
  const [row] = await sql()`select done, actual_duration_min, actual_distance_m, effort
    from workouts where id = ${id}`;
  return row;
}

const dayCell = (page: Page) => page.getByRole("gridcell", { name: new RegExp(`^${DAY},`) });

/** Tap a card away from its done toggle. */
async function openCard(card: Locator) {
  const box = await card.boundingBox();
  if (!box) throw new Error("workout card not visible");
  await card.click({ position: { x: box.width / 2, y: box.height / 2 } });
}

async function gotoMonth(page: Page, path = "/app") {
  await page.goto(`${path}?month=${MONTH}`);
  await expect(page.getByRole("heading", { name: "March 2033" })).toBeVisible();
}

test("Use this marks the workout done with Strava's duration and distance", async ({ page }) => {
  const workoutId = await seedTestWorkout({ date: DAY, type: "tempo" });
  await seedActivity({ name: "Lunch Tempo", distanceM: 10_234, movingTimeS: 2_989 });
  await gotoMonth(page);

  const card = dayCell(page).locator("[data-slot=workout-card]");
  await expect(card.getByRole("img", { name: "Strava activity to confirm" })).toBeVisible();
  // Matched on its workout: no separate chip for it.
  await expect(dayCell(page).locator("[data-slot=strava-chip]")).toHaveCount(0);

  await openCard(card);
  const dialog = page.getByRole("dialog", { name: "Edit workout" });
  const panel = dialog.getByRole("region", { name: "From Strava" });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Lunch Tempo");
  await expect(panel).toContainText("10.23 km · 50 min");
  await expect(panel.getByRole("img", { name: "Powered by Strava" })).toBeVisible();

  await panel.getByRole("button", { name: "Use this" }).click();
  await expect(dialog.getByText(/^Done on /)).toBeVisible();
  await expect(panel).toBeHidden();
  await expect(dialog.getByRole("button", { name: "How did it go?" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(dialog.getByRole("spinbutton", { name: "Duration (min)" })).toHaveValue("50");
  await expect(dialog.getByRole("textbox", { name: "Distance (km)" })).toHaveValue("10.23");
  await expect(card.getByRole("img", { name: /Strava/ })).toHaveCount(0);

  expect(await workoutRow(workoutId)).toEqual({
    done: true,
    actual_duration_min: 50,
    actual_distance_m: 10_234,
    effort: null,
  });

  // Once used, it is never suggested again.
  await page.reload();
  await expect(dayCell(page).locator("[data-slot=workout-card]")).toHaveAttribute(
    "data-done",
    "true",
  );
  await expect(dayCell(page).getByRole("img", { name: /Strava/ })).toHaveCount(0);
  await expect(dayCell(page).locator("[data-slot=strava-chip]")).toHaveCount(0);
});

test("a chip adds an unmatched activity as a done workout", async ({ page }) => {
  await seedActivity({
    name: "Evening Swim",
    sportType: "Swim",
    distanceM: 1_500,
    movingTimeS: 1_810,
  });
  await gotoMonth(page);
  await expect(dayCell(page).locator("[data-slot=workout-card]")).toHaveCount(0);

  await dayCell(page)
    .getByRole("button", { name: "Strava: Evening Swim. Add as done workout" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Add as done workout" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("img", { name: "Powered by Strava" })).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Type" })).toHaveText(/Other/);
  await expect(dialog.getByLabel("Date")).toHaveValue(DAY);
  await expect(dialog.getByRole("spinbutton", { name: "Duration (min)" })).toHaveValue("30");
  await expect(dialog.getByRole("textbox", { name: "Distance (km)" })).toHaveValue("1.5");

  await dialog.getByRole("spinbutton", { name: "Duration (min)" }).fill("32");
  await dialog.getByRole("button", { name: "Add as done workout" }).click();
  await expect(dialog).toBeHidden();

  const card = dayCell(page).locator("[data-slot=workout-card]");
  await expect(card).toHaveAttribute("data-done", "true");
  await expect(dayCell(page).locator("[data-slot=strava-chip]")).toHaveCount(0);

  await openCard(card);
  const edit = page.getByRole("dialog", { name: "Edit workout" });
  await expect(edit.getByRole("button", { name: "How did it go?" })).toContainText(
    "32 min · 1.5 km",
  );
  await expect(edit.getByRole("region", { name: "From Strava" })).toHaveCount(0);
});

test("the trainer sees the student's feedback, but no Strava panel, mark or chip", async ({
  page,
  browser,
}) => {
  // The e2e user coaches the second user, who confirmed one Strava activity
  // and has two more waiting: one matching a workout, one for a chip.
  await coachSecondUser();
  const used = await seedTestWorkout({ date: DAY, type: "run", userId: E2E_USER2_ID });
  await sql()`update workouts set done = true, completed_at = now(),
    actual_duration_min = 50, actual_distance_m = 10234 where id = ${used}`;
  await seedActivity({
    userId: E2E_USER2_ID,
    name: "Secret Confirmed Run",
    distanceM: 10_234,
    movingTimeS: 2_989,
    workoutId: used,
  });
  await seedTestWorkout({ date: DAY, type: "bike", userId: E2E_USER2_ID });
  await seedActivity({
    userId: E2E_USER2_ID,
    name: "Secret Suggested Ride",
    sportType: "Ride",
    distanceM: 30_000,
    movingTimeS: 3_600,
  });
  await seedActivity({
    userId: E2E_USER2_ID,
    name: "Secret Chip Yoga",
    sportType: "Yoga",
    distanceM: 0,
    movingTimeS: 1_800,
  });

  // The student sees all of it on their own calendar…
  const studentContext = await browser.newContext({
    storageState: sessionStorageState(await createSecondUserSession(), STRAVA_BASE_URL),
  });
  const student = await studentContext.newPage();
  await gotoMonth(student);
  await expect(
    dayCell(student).getByRole("img", { name: "Strava activity to confirm" }),
  ).toHaveCount(1);
  await expect(
    dayCell(student).getByRole("button", { name: /^Strava: Secret Chip Yoga/ }),
  ).toBeVisible();
  await studentContext.close();

  // …the trainer none of it.
  await gotoMonth(page, STUDENT_PATH);
  const cell = dayCell(page);
  await expect(cell.locator("[data-slot=workout-card]")).toHaveCount(2);
  await expect(cell.locator("[data-slot=strava-mark]")).toHaveCount(0);
  await expect(cell.locator("[data-slot=strava-chip]")).toHaveCount(0);
  await expect(page.getByText(/strava/i)).toHaveCount(0);
  expect(await page.content()).not.toContain("Secret");

  // The confirmed values are ordinary feedback to the trainer.
  await openCard(cell.locator("[data-slot=workout-card][data-done]"));
  const dialog = page.getByRole("dialog", { name: "Workout", exact: true });
  const feedback = dialog.locator("[data-slot=workout-feedback]");
  await expect(feedback).toContainText("Duration50 min");
  await expect(feedback).toContainText("Distance10.23 km");
  await expect(dialog.getByRole("region", { name: "From Strava" })).toHaveCount(0);
  await expect(dialog.getByText(/strava/i)).toHaveCount(0);
  expect(await page.content()).not.toContain("Secret");
});

test("suggestions work at 375px in dark mode", async ({ browser }) => {
  await seedTestWorkout({ date: DAY, type: "run" });
  await seedActivity({ name: "Morning Run", distanceM: 8_000, movingTimeS: 2_400 });
  await seedActivity({
    name: "A Rather Long Evening Walk Name",
    sportType: "Walk",
    distanceM: 4_000,
    movingTimeS: 3_000,
  });
  const context = await browser.newContext({
    baseURL: STRAVA_BASE_URL,
    storageState: "e2e/.auth/state.json",
    viewport: { width: 375, height: 812 },
    colorScheme: "dark",
    // A phone: touch, coarse pointer, the done toggle on the card's left.
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await gotoMonth(page);
  const noOverflow = async () =>
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);

  const cell = dayCell(page);
  await expect(cell.getByRole("img", { name: "Strava activity to confirm" })).toBeVisible();
  const chip = cell.getByRole("button", { name: /^Strava: A Rather Long Evening Walk Name/ });
  await expect(chip).toBeVisible();
  const [chipBox, cellBox] = [await chip.boundingBox(), await cell.boundingBox()];
  expect(chipBox!.x + chipBox!.width).toBeLessThanOrEqual(cellBox!.x + cellBox!.width + 0.5);
  await noOverflow();

  // A phone-sized card is little more than its done toggle, and a tap snaps to
  // that button: open the card through its labelled edit button instead.
  await cell.getByRole("button", { name: /^Edit Run/ }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Edit workout" });
  const panel = dialog.getByRole("region", { name: "From Strava" });
  await expect(panel.getByRole("button", { name: "Use this" })).toBeVisible();
  const mark = panel.getByRole("img", { name: "Powered by Strava" });
  expect(await mark.evaluate((img: HTMLImageElement) => img.currentSrc)).toContain(
    "powered-by-strava-white.svg",
  );
  await noOverflow();
  await context.close();
});
