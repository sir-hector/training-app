import { config } from "dotenv";
import { expect, test, type Page } from "@playwright/test";
import {
  E2E_USER2_ID,
  clearTestCoaching,
  clearTestEvents,
  clearTestWorkouts,
  coachSecondUser,
  seedTestEvent,
} from "./test-user";

config({ path: [".env.local", ".env"], quiet: true });

// Far from "now" and from the other specs' months so the grid is stable.
const MONTH = "2033-09";
const DAY = "2033-09-25";
const STUDENT_PATH = `/app/students/${E2E_USER2_ID}`;

test.beforeEach(async () => {
  await clearTestCoaching();
  await clearTestWorkouts();
  await clearTestEvents();
});

const cellOf = (page: Page, day = DAY) =>
  page.getByRole("gridcell", { name: new RegExp(`^${day},`) });

test("add an event, see it on its day and in the countdown, edit it, delete it", async ({
  page,
}) => {
  await page.goto(`/app?month=${MONTH}`);
  // No events yet: no countdown area.
  await expect(page.getByRole("region", { name: "Upcoming events" })).toHaveCount(0);

  // The day's add dialog offers "Workout / Event".
  await cellOf(page).click();
  const addWorkout = page.getByRole("dialog", { name: "Add workout" });
  const toggle = addWorkout.getByRole("group", { name: "What to add" });
  await expect(toggle.getByRole("button", { name: "Workout" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await toggle.getByRole("button", { name: "Event" }).click();

  const add = page.getByRole("dialog", { name: "Add event" });
  await expect(add).toBeVisible();
  await add.getByRole("textbox", { name: "Name" }).fill("Berlin Marathon");
  // A race takes an optional distance; a test doesn't.
  const distance = add.getByRole("textbox", { name: /Distance/ });
  await expect(distance).toBeVisible();
  await add.getByRole("combobox", { name: "Kind" }).click();
  await page.getByRole("option", { name: "Test", exact: true }).click();
  await expect(distance).toHaveCount(0);
  await add.getByRole("combobox", { name: "Kind" }).click();
  await page.getByRole("option", { name: "Race", exact: true }).click();
  await distance.fill("42.195");
  await add.getByRole("textbox", { name: "Notes" }).fill("Goal: sub 3:30");
  await add.getByRole("button", { name: "Add event" }).click();
  await expect(add).toBeHidden();

  // On its day, above the workouts, and nothing was added as a workout.
  const cell = page.getByRole("gridcell", { name: `${DAY}, 0 workouts, 1 event` });
  const card = cell.locator("[data-slot=event-card]");
  await expect(card).toHaveText("Berlin Marathon");
  await expect(card).toHaveAccessibleName(/^Event: Berlin Marathon \(Race\), .+ to go$/);

  // In the countdown, which jumps to the event's month from anywhere.
  await page.goto("/app?month=2033-01");
  const countdown = page.getByRole("region", { name: "Upcoming events" });
  const item = countdown.getByRole("link", { name: /Berlin Marathon/ });
  await expect(item).toContainText(/to go/);
  await expect(item).toContainText("42.195 km");
  await item.click();
  await expect(page).toHaveURL(new RegExp(`\\?month=${MONTH}$`));
  await expect(page.getByRole("heading", { name: "September 2033" })).toBeVisible();

  // Edit it: the dialog shows the countdown too.
  await cellOf(page).locator("[data-slot=event-card]").click();
  const edit = page.getByRole("dialog", { name: "Edit event" });
  await expect(edit.locator("[data-slot=event-countdown]")).toContainText(/to go$/);
  await expect(edit.getByRole("textbox", { name: /Distance/ })).toHaveValue("42.195");
  await edit.getByRole("textbox", { name: "Name" }).fill("Berlin Marathon 2033");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
  await expect(cellOf(page).locator("[data-slot=event-card]")).toHaveText("Berlin Marathon 2033");
  await expect(
    page.getByRole("region", { name: "Upcoming events" }).getByRole("link"),
  ).toContainText("Berlin Marathon 2033");

  // Delete it.
  await cellOf(page).locator("[data-slot=event-card]").click();
  await page
    .getByRole("dialog", { name: "Edit event" })
    .getByRole("button", { name: "Delete" })
    .click();
  const confirm = page.getByRole("alertdialog", { name: "Delete this event?" });
  await confirm.getByRole("button", { name: "Delete" }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByRole("gridcell", { name: `${DAY}, 0 workouts` })).toBeVisible();
  await expect(page.locator("[data-slot=event-card]")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Upcoming events" })).toHaveCount(0);
});

test("the countdown lists every upcoming event, nearest first, and skips past ones", async ({
  page,
}) => {
  await seedTestEvent({ date: "2020-01-05", name: "Long gone" });
  await seedTestEvent({ date: "2034-04-23", name: "London Marathon", distanceM: 42195 });
  await seedTestEvent({ date: "2033-10-12", name: "Club 10k", distanceM: 10000 });
  await seedTestEvent({ date: "2033-11-01", name: "VO2max test", kind: "test" });

  await page.goto(`/app?month=${MONTH}`);
  const items = page.getByRole("region", { name: "Upcoming events" }).getByRole("link");
  await expect(items).toHaveCount(3);
  await expect(items.nth(0)).toContainText("Club 10k");
  await expect(items.nth(1)).toContainText("VO2max test");
  await expect(items.nth(2)).toContainText("London Marathon");
});

test("a trainer sees the student's event read-only, and their next event on the Students list", async ({
  page,
}) => {
  await coachSecondUser();
  await seedTestEvent({
    userId: E2E_USER2_ID,
    date: DAY,
    name: "Berlin Marathon",
    distanceM: 42195,
    notes: "Goal: sub 3:30",
  });

  // The Students list shows the next event and its countdown.
  await page.goto("/app/students");
  const row = page.locator("[data-slot=student-row]");
  await expect(row.locator("[data-slot=next-event]")).toContainText(
    /Berlin Marathon \(42\.195 km\) · .+ to go/,
  );

  await page.goto(`${STUDENT_PATH}?month=${MONTH}`);
  await expect(
    page.getByRole("region", { name: "Upcoming events" }).getByRole("link", {
      name: /Berlin Marathon/,
    }),
  ).toBeVisible();
  const card = cellOf(page).locator("[data-slot=event-card]");
  await expect(card).toHaveText("Berlin Marathon");
  await card.click();

  // The event opens read-only: no form, no delete, no save.
  const view = page.getByRole("dialog", { name: "Berlin Marathon" });
  await expect(view).toBeVisible();
  await expect(view.locator("[data-slot=event-countdown]")).toContainText(/to go$/);
  await expect(view.locator("[data-slot=event-details]")).toContainText("42.195 km");
  await expect(view.locator("[data-slot=event-details]")).toContainText("Goal: sub 3:30");
  await expect(view.getByRole("textbox")).toHaveCount(0);
  await expect(view.getByRole("button", { name: "Delete" })).toHaveCount(0);
  await expect(view.getByRole("button", { name: /Save/ })).toHaveCount(0);
  await view.getByRole("button", { name: "Close" }).first().click();
  await expect(view).toBeHidden();

  // Adding on the student's calendar is workouts only: no "Event" choice.
  await cellOf(page, "2033-09-24").click();
  const add = page.getByRole("dialog", { name: "Add workout" });
  await expect(add).toBeVisible();
  await expect(add.getByRole("group", { name: "What to add" })).toHaveCount(0);
});

test("many events fit a 375px phone in dark mode, with the calendar still in view", async ({
  browser,
  baseURL,
}) => {
  for (let i = 1; i <= 8; i++) {
    await seedTestEvent({
      date: `2033-10-${String(i * 3).padStart(2, "0")}`,
      name: `A rather long event name number ${i}`,
      distanceM: 21097,
    });
  }
  await seedTestEvent({ date: DAY, name: "Berlin Marathon", distanceM: 42195 });

  const context = await browser.newContext({
    storageState: "e2e/.auth/state.json",
    viewport: { width: 375, height: 667 },
    colorScheme: "dark",
    baseURL,
  });
  const page = await context.newPage();
  await page.goto(`/app?month=${MONTH}`);

  const countdown = page.getByRole("region", { name: "Upcoming events" });
  await expect(countdown.getByRole("link")).toHaveCount(9);
  // One row that scrolls sideways, not a stack that pushes the calendar down.
  const box = await countdown.boundingBox();
  expect(box!.height).toBeLessThan(80);
  const grid = page.getByRole("grid");
  const gridBox = await grid.boundingBox();
  expect(gridBox!.y).toBeLessThan(667 / 2);
  await expect(cellOf(page).locator("[data-slot=event-card]")).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  await context.close();
});
