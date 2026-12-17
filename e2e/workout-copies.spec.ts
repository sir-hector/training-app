import { config } from "dotenv";
import { neon } from "@neondatabase/serverless";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  E2E_USER2_ID,
  E2E_USER_ID,
  clearTestCoaching,
  clearTestWorkouts,
  coachSecondUser,
} from "./test-user";

config({ path: [".env.local", ".env"], quiet: true });

// Far from "now" and from the other specs' months so the grid is stable.
// September 2033: the grid runs Mon 29 Aug – Sun 9 Oct.
const MONTH = "2033-09";
const HEADING = "September 2033";

test.beforeEach(async () => {
  await clearTestCoaching();
  await clearTestWorkouts();
});

const cellOf = (page: Page, iso: string) =>
  page.getByRole("gridcell", { name: new RegExp(`^${iso},`) });

/** Tap a card away from its done toggle: its middle, on any device. */
async function openCard(card: Locator) {
  const box = await card.boundingBox();
  if (!box) throw new Error("workout card not visible");
  await card.click({ position: { x: box.width / 2, y: box.height / 2 } });
}

async function notesOf(page: Page, iso: string): Promise<string> {
  await openCard(cellOf(page, iso).locator("[data-slot=workout-card]"));
  const dialog = page.getByRole("dialog", { name: "Edit workout" });
  const notes = await dialog.getByRole("textbox", { name: "Notes" }).inputValue();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  return notes;
}

async function seedWorkout(userId: string, createdBy: string, date: string, type: string) {
  await neon(process.env.DATABASE_URL!)`insert into workouts
    (user_id, created_by, date, type, notes, done, completed_at, effort, feedback_note)
    values (${userId}, ${createdBy}, ${date}, ${type}::workout_type, ${`${type} notes`},
      true, now(), 7, 'went well')`;
}

test("repeat a workout every week for 4 weeks; editing one copy leaves the others unchanged", async ({
  page,
}) => {
  await page.goto(`/app?month=${MONTH}`);
  await expect(page.getByRole("heading", { name: HEADING })).toBeVisible();

  await cellOf(page, "2033-09-07").click();
  const dialog = page.getByRole("dialog", { name: "Add workout" });
  await dialog.getByRole("combobox", { name: "Type" }).click();
  await page.getByRole("option", { name: "Run", exact: true }).click();
  await dialog.getByRole("textbox", { name: "Notes" }).fill("easy 5k");

  await dialog.getByRole("switch", { name: "Repeat weekly" }).click();
  const until = dialog.getByLabel("Repeat every week until");
  // Defaults to four workouts in all.
  await expect(until).toHaveValue("2033-09-28");
  await expect(dialog.getByTestId("repeat-count")).toContainText("Creates 4 workouts");
  // Past the 52-week limit the dialog says so.
  await until.fill("2034-12-31");
  await expect(dialog.getByText("Repeat for at most 52 weeks.")).toBeVisible();
  await until.fill("2033-09-28");
  await expect(dialog.getByTestId("repeat-count")).toContainText(
    "Creates 4 workouts, every Wednesday until 28 Sep 2033",
  );
  await dialog.getByRole("button", { name: "Add workout" }).click();
  await expect(dialog).toBeHidden();

  const weeks = ["2033-09-07", "2033-09-14", "2033-09-21", "2033-09-28"];
  for (const iso of weeks) {
    await expect(cellOf(page, iso)).toHaveAttribute("aria-label", `${iso}, 1 workout`);
  }
  await expect(cellOf(page, "2033-10-05")).toHaveAttribute("aria-label", "2033-10-05, 0 workouts");

  // Edit the third copy only.
  await openCard(cellOf(page, "2033-09-21").locator("[data-slot=workout-card]"));
  const edit = page.getByRole("dialog", { name: "Edit workout" });
  await edit.getByRole("textbox", { name: "Notes" }).fill("tempo 3 × 2k");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();

  await page.reload();
  expect(await notesOf(page, "2033-09-21")).toBe("tempo 3 × 2k");
  for (const iso of ["2033-09-07", "2033-09-14", "2033-09-28"]) {
    expect(await notesOf(page, iso)).toBe("easy 5k");
  }
});

test("copy a week to the next week: planned copies on the same weekdays", async ({ page }) => {
  // Mon 5 and Wed 7 September, both done with feedback.
  await seedWorkout(E2E_USER_ID, E2E_USER_ID, "2033-09-05", "run");
  await seedWorkout(E2E_USER_ID, E2E_USER_ID, "2033-09-07", "gym");

  await page.goto(`/app?month=${MONTH}`);
  await expect(page.getByRole("heading", { name: HEADING })).toBeVisible();
  await page.getByRole("button", { name: "Copy week" }).click();
  const dialog = page.getByRole("dialog", { name: "Copy week" });
  await dialog.getByRole("combobox", { name: "Week to copy" }).click();
  await page.getByRole("option", { name: "5 Sep – 11 Sep · 2 workouts" }).click();
  // The target follows the source: the week after.
  await expect(dialog.getByLabel("Copy to the week of")).toHaveValue("2033-09-12");
  await expect(dialog.getByTestId("copy-week-summary")).toHaveText(
    "Creates 2 workouts over 1 week. Each copy is a separate workout.",
  );
  await dialog.getByRole("button", { name: "Create 2 workouts" }).click();
  await expect(dialog).toBeHidden();

  for (const iso of ["2033-09-12", "2033-09-14"]) {
    const cell = cellOf(page, iso);
    await expect(cell).toHaveAttribute("aria-label", `${iso}, 1 workout`);
    // Copies are planned, never done.
    await expect(cell.locator("[data-slot=workout-card]")).not.toHaveAttribute("data-done", "true");
  }
  await expect(cellOf(page, "2033-09-05").locator("[data-slot=workout-card]")).toHaveAttribute(
    "data-done",
    "true",
  );

  // The copy has the workout but none of its feedback.
  await openCard(cellOf(page, "2033-09-14").locator("[data-slot=workout-card]"));
  const edit = page.getByRole("dialog", { name: "Edit workout" });
  await expect(edit.getByRole("textbox", { name: "Notes" })).toHaveValue("gym notes");
  await expect(edit.getByText("Planned", { exact: true })).toBeVisible();
  await expect(edit.getByRole("button", { name: "Mark as done" })).toBeVisible();
});

test("a trainer copies a student's week: the copies are assigned workouts", async ({ page }) => {
  await coachSecondUser();
  await seedWorkout(E2E_USER2_ID, E2E_USER2_ID, "2033-09-06", "run");

  await page.goto(`/app/students/${E2E_USER2_ID}?month=${MONTH}`);
  await expect(page.getByRole("heading", { name: HEADING })).toBeVisible();
  await page.getByRole("button", { name: "Copy week" }).click();
  const dialog = page.getByRole("dialog", { name: "Copy week" });
  await dialog.getByRole("combobox", { name: "Week to copy" }).click();
  await page.getByRole("option", { name: "5 Sep – 11 Sep · 1 workout" }).click();
  await dialog.getByLabel("Number of weeks").fill("2");
  await expect(dialog.getByTestId("copy-week-summary")).toContainText(
    "Creates 2 workouts over 2 weeks.",
  );
  await dialog.getByRole("button", { name: "Create 2 workouts" }).click();
  await expect(dialog).toBeHidden();

  for (const iso of ["2033-09-13", "2033-09-20"]) {
    const card = cellOf(page, iso).locator("[data-slot=workout-card]");
    await expect(card).toHaveAttribute("data-assigned", "true");
    await expect(card).not.toHaveAttribute("data-done", "true");
  }
  // The original stays the student's.
  await expect(cellOf(page, "2033-09-06").locator("[data-slot=workout-card]")).not.toHaveAttribute(
    "data-assigned",
    "true",
  );
});
