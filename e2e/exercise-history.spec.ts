import { config } from "dotenv";
import { neon } from "@neondatabase/serverless";
import { expect, test, type Page } from "@playwright/test";
import { format } from "date-fns";
import { addDaysIso } from "../src/lib/workout-stats";
import { E2E_USER_ID, clearTestWorkouts } from "./test-user";

config({ path: [".env.local", ".env"], quiet: true });

test.beforeEach(async () => {
  await clearTestWorkouts();
});

// Records only count workouts dated today or earlier, so both are in the
// past (with a day of slack for the server's and the browser's clocks).
const today = format(new Date(), "yyyy-MM-dd");
const FIRST = addDaysIso(today, -3);
const SECOND = addDaysIso(today, -2);

/** A planned gym workout with one Back squat set, not ticked yet. */
async function seedSquat(date: string, weightKg: number) {
  const structure = {
    kind: "strength",
    exercises: [{ name: "Back squat", sets: [{ reps: 5, weightKg }] }],
  };
  await neon(process.env.DATABASE_URL!)`
    insert into workouts (user_id, created_by, date, type, structure)
    values (${E2E_USER_ID}, ${E2E_USER_ID}, ${date}, 'gym', ${JSON.stringify(structure)}::jsonb)`;
}

const cellOf = (page: Page, iso: string) =>
  page.getByRole("gridcell", { name: new RegExp(`^${iso},`) });

/** Open the day's workout and tick its only exercise, which finishes it. */
async function finish(page: Page, iso: string) {
  await page.goto(`/app?month=${iso.slice(0, 7)}`);
  // The edit button is visually hidden on phones, so use the keyboard everywhere.
  await cellOf(page, iso)
    .getByRole("button", { name: /^Edit Gym/ })
    .press("Enter");
  const dialog = page.getByRole("dialog", { name: "Edit workout" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("checkbox", { name: /^Back squat/ }).check();
  await expect(dialog.locator('[data-slot="exercise-checklist"]:not([aria-busy])')).toBeVisible();
  await expect(dialog.locator('[data-slot="workout-status"]')).toContainText("Done on");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
}

test("a heavier second session is a PR on the calendar and in the exercise history", async ({
  page,
}) => {
  await seedSquat(FIRST, 100);
  await seedSquat(SECOND, 110);

  await finish(page, FIRST);
  await finish(page, SECOND);

  // Calendar: the second workout carries the badge, the first doesn't.
  await page.goto(`/app?month=${SECOND.slice(0, 7)}`);
  const badge = (iso: string) =>
    cellOf(page, iso).getByRole("img", { name: "Personal record: Back squat" });
  await expect(badge(SECOND)).toBeVisible();
  if (FIRST.slice(0, 7) === SECOND.slice(0, 7)) await expect(badge(FIRST)).toHaveCount(0);

  // And so does its dialog.
  await cellOf(page, SECOND)
    .getByRole("button", { name: /^Edit Gym/ })
    .press("Enter");
  const dialog = page.getByRole("dialog", { name: "Edit workout" });
  await expect(dialog.locator('[data-slot="workout-records"]')).toContainText("Back squat");
  await expect(dialog.getByRole("img", { name: "Personal record" })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // Stats: the exercise list, then its history.
  await page.goto("/app/stats");
  const exercises = page.getByRole("region", { name: "Exercises" });
  await exercises.scrollIntoViewIfNeeded();
  // 110 × (1 + 5/30) = 128.33 → 128.5
  await expect(exercises.getByText("est. 1RM 128.5 kg")).toBeVisible();
  await exercises.getByText("Back squat", { exact: true }).click();

  await expect(
    exercises.getByRole("img", { name: /^Best est\. 1RM per session for Back squat: 2 sessions/ }),
  ).toBeVisible();
  const table = exercises.getByRole("table", { name: "Back squat" });
  const rows = table.getByRole("row");
  await expect(rows).toHaveCount(3); // header + 2 sessions, newest first
  await expect(rows.nth(1)).toContainText("110 kg × 5");
  await expect(rows.nth(1)).toContainText("128.5 kg");
  await expect(
    rows.nth(1).getByRole("img", { name: "Personal record: est. 1RM, heaviest weight" }),
  ).toBeVisible();
  await expect(rows.nth(2)).toContainText("100 kg × 5");
  await expect(rows.nth(2).getByRole("img")).toHaveCount(0);
});
