import { config } from "dotenv";
import { expect, test, type Page } from "@playwright/test";
import {
  E2E_USER2_ID,
  clearTestCoaching,
  clearTestEvents,
  coachSecondUser,
  resetTestTrainingProfile,
  restoreTestTrainingProfiles,
  seedTestEvent,
  seedTestTrainingProfile,
} from "./test-user";

config({ path: [".env.local", ".env"], quiet: true });

const STUDENT_PATH = `/app/students/${E2E_USER2_ID}`;

test.beforeEach(async () => {
  await clearTestCoaching();
  await clearTestEvents();
});

// Every other spec expects the e2e users past the questionnaire.
test.afterEach(async () => {
  await restoreTestTrainingProfiles();
});

const reminderOf = (page: Page) => page.getByRole("region", { name: "Training profile reminder" });
const stepHeading = (page: Page, name: string) =>
  page.getByRole("heading", { name, level: 2, exact: true });

async function next(page: Page, heading: string) {
  await page.getByRole("button", { name: "Next" }).click();
  await expect(stepHeading(page, heading)).toBeVisible();
}

test("a new user skips the questionnaire, fills it in from the reminder, then edits it in Settings", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetTestTrainingProfile();
  await seedTestEvent({ date: "2039-04-24", name: "Berlin Marathon", distanceM: 42195 });

  // First sign-in: the calendar sends a new user to the questionnaire.
  await page.goto("/app");
  await expect(page).toHaveURL(/\/app\/training-profile$/);
  await expect(page.getByText("Step 1 of 4")).toBeVisible();
  await expect(stepHeading(page, "Your goal")).toBeVisible();

  // Skip it: the calendar shows a reminder instead, and keeps showing it.
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(reminderOf(page)).toBeVisible();
  await page.reload();
  await expect(reminderOf(page)).toBeVisible();

  // Fill it in from the reminder.
  await reminderOf(page).getByRole("link", { name: "Tell us about your training" }).click();
  await expect(page).toHaveURL(/\/app\/training-profile$/);

  // Step 1: a choice is required before moving on.
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Pick a goal" })).toBeVisible();
  await page.getByRole("radio", { name: "Race" }).check();
  await page.getByRole("combobox", { name: "Race event (optional)" }).click();
  await page.getByRole("option", { name: /Berlin Marathon/ }).click();
  await page.getByRole("textbox", { name: "Target (optional)" }).fill("sub-4h");
  await next(page, "Where you are now");

  // Step 2: experience and running.
  await page.getByRole("radio", { name: "Intermediate" }).check();
  await page.getByRole("textbox", { name: "Typical km a week" }).fill("30");
  await page.getByRole("combobox", { name: "Recent result: distance" }).click();
  await page.getByRole("option", { name: "Half marathon" }).click();
  await page.getByRole("textbox", { name: "Recent result: time" }).fill("1:52:00");
  await next(page, "Strength and limitations");

  // Step 3: a lift and a limitation; Back keeps the earlier answers.
  await page.getByRole("button", { name: "Add lift" }).click();
  await page.getByRole("textbox", { name: "Lift 1 name" }).fill("Squat");
  await page.getByRole("textbox", { name: "Lift 1 kg" }).fill("100");
  await page.getByRole("textbox", { name: "Lift 1 reps" }).fill("5");
  await page.getByRole("textbox", { name: "Limitations (optional)" }).fill("Left knee");
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("textbox", { name: "Typical km a week" })).toHaveValue("30");
  await next(page, "Strength and limitations");
  await expect(page.getByRole("textbox", { name: "Lift 1 name" })).toHaveValue("Squat");
  await next(page, "When you can train");

  // Step 4: sessions must fit the days.
  for (const day of ["Monday", "Wednesday", "Saturday"]) {
    await page.getByRole("checkbox", { name: day }).check();
  }
  await page.getByRole("textbox", { name: /^Saturday: longest session/ }).fill("120");
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "More run sessions" }).click();
  await page.getByRole("button", { name: "More strength sessions" }).click();
  await page.getByRole("radio", { name: "Gym" }).check();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "4 sessions don't fit" })).toBeVisible();
  await page.getByRole("checkbox", { name: "Two sessions a day is fine" }).check();
  await page.getByRole("button", { name: "Finish" }).click();

  // Done: back on the calendar, and the reminder is gone.
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("heading", { name: "Training", level: 1 })).toBeVisible();
  await expect(reminderOf(page)).toHaveCount(0);

  // Settings shows it, and edits it.
  await page.goto("/app/settings");
  const section = page.getByRole("region", { name: "Training profile" });
  await expect(section).toContainText("Race");
  await expect(section).toContainText("Berlin Marathon");
  await expect(section).toContainText("sub-4h");
  await expect(section).toContainText("Half marathon in 1:52:00");
  await expect(section).toContainText("Squat: 100 kg × 5");
  await expect(section).toContainText("Left knee");
  await expect(section).toContainText("4 a week: 3 × Run, 1 × Strength (two a day is fine)");
  await expect(section).toContainText("Sat · ≤120 min");

  await section.getByRole("link", { name: "Edit training profile" }).click();
  await expect(page).toHaveURL(/\/app\/training-profile\?from=settings$/);
  await expect(page.getByRole("radio", { name: "Race" })).toBeChecked();
  // Finished once, so leaving is "Cancel" now.
  await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Skip for now" })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Target (optional)" }).fill("sub-3:50");
  await next(page, "Where you are now");
  await next(page, "Strength and limitations");
  await next(page, "When you can train");
  await expect(page.getByRole("checkbox", { name: "Saturday" })).toBeChecked();
  await page.getByRole("button", { name: "Finish" }).click();

  await expect(page).toHaveURL(/\/app\/settings$/);
  await expect(section).toContainText("sub-3:50");
  await expect(section).not.toContainText("sub-4h");
});

test("the reminder can be dismissed for good", async ({ page }) => {
  await resetTestTrainingProfile();
  await page.goto("/app/training-profile");
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page).toHaveURL(/\/app$/);

  await reminderOf(page).getByRole("button", { name: "Dismiss reminder" }).click();
  await expect(reminderOf(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Training", level: 1 })).toBeVisible();
  await expect(reminderOf(page)).toHaveCount(0);

  // Still reachable from Settings.
  await page.goto("/app/settings");
  await page.getByRole("link", { name: "Fill in your training profile" }).click();
  await expect(page).toHaveURL(/\/app\/training-profile\?from=settings$/);
  await expect(stepHeading(page, "Your goal")).toBeVisible();
});

test("a trainer sees their student's training profile, read-only", async ({ page }) => {
  await coachSecondUser();
  await resetTestTrainingProfile(E2E_USER2_ID);

  await page.goto(STUDENT_PATH);
  const profile = page.locator("[data-slot=student-profile]");
  await expect(profile).toHaveText("E2E Student hasn't filled in their training profile yet.");

  await seedTestTrainingProfile({
    goal: { kind: "strength", eventId: null, target: "100 kg squat" },
    current: {
      experience: "beginner",
      running: null,
      lifts: [{ name: "Squat", kg: 80, reps: 5 }],
      limitations: "Sore shoulder",
    },
    availability: {
      days: [
        { weekday: 1, maxMinutes: 60 },
        { weekday: 3, maxMinutes: null },
      ],
      sessions: { run: 0, bike: 0, strength: 2, mobility: 0 },
      twoPerDay: false,
      equipment: "home",
    },
  });
  await page.reload();
  // Folded to one line above the calendar; opens to the whole profile.
  await expect(profile).toContainText("Get stronger · 100 kg squat");
  await expect(profile.getByText("Sore shoulder")).toBeHidden();
  await profile.getByText("Training profile", { exact: true }).click();
  await expect(profile.getByText("Sore shoulder")).toBeVisible();
  await expect(profile).toContainText("Squat: 80 kg × 5");
  await expect(profile).toContainText("Home (dumbbells, kettlebells)");
  // Nothing to edit, and the calendar is still there below it.
  await expect(profile.getByRole("link")).toHaveCount(0);
  await expect(profile.getByText("Edit")).toHaveCount(0);
  await expect(page.getByRole("grid")).toBeVisible();
});
