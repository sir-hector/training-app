import { config } from "dotenv";
import { expect, test, type Page } from "@playwright/test";
import {
  clearTestAiDrafts,
  clearTestEvents,
  clearTestPlans,
  clearTestWorkouts,
  resetTestTrainingProfile,
  restoreTestTrainingProfiles,
  seedTestEvent,
} from "./test-user";

config({ path: [".env.local", ".env"], quiet: true });

// The e2e server drafts with the deterministic fake provider (playwright.config.ts):
// nothing here calls a real AI.

test.beforeEach(async () => {
  await clearTestAiDrafts();
  await clearTestWorkouts();
  await clearTestPlans();
  await clearTestEvents();
  await resetTestTrainingProfile();
});

// Every other spec expects the e2e users past the questionnaire.
test.afterEach(async () => {
  await restoreTestTrainingProfiles();
});

const stepHeading = (page: Page, name: string) =>
  page.getByRole("heading", { name, level: 2, exact: true });

async function next(page: Page, heading: string) {
  await page.getByRole("button", { name: "Next" }).click();
  await expect(stepHeading(page, heading)).toBeVisible();
}

/** A race goal on the given event; runs twice and a gym session on Tue, Thu and Sat. */
async function fillProfile(page: Page, eventName: string) {
  await page.goto("/app/training-profile");
  await expect(stepHeading(page, "Your goal")).toBeVisible();
  await page.getByRole("radio", { name: "Race" }).check();
  await page.getByRole("combobox", { name: "Race event (optional)" }).click();
  await page.getByRole("option", { name: new RegExp(eventName) }).click();
  await next(page, "Where you are now");
  await page.getByRole("radio", { name: "Intermediate" }).check();
  await page.getByRole("textbox", { name: "Typical km a week" }).fill("25");
  await next(page, "Strength and limitations");
  await next(page, "When you can train");
  for (const day of ["Tuesday", "Thursday", "Saturday"]) {
    await page.getByRole("checkbox", { name: day }).check();
  }
  await page.getByRole("textbox", { name: /^Tuesday: longest session/ }).fill("60");
  for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "More run sessions" }).click();
  await page.getByRole("button", { name: "More strength sessions" }).click();
  await page.getByRole("radio", { name: "Gym" }).check();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page).toHaveURL(/\/app$/);
}

test("fill in the profile, draft a plan with AI, review it, and apply it to end on the race", async ({
  page,
}) => {
  test.setTimeout(120_000);
  // About five weeks out, so the draft (next Monday through race week) fits before it.
  const raceDay = new Date(Date.now() + 35 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await seedTestEvent({ date: raceDay, name: "E2E Draft Race", distanceM: 10000 });
  await fillProfile(page, "E2E Draft Race");

  // From Plans, the first draft asks for consent.
  await page.goto("/app/plans");
  await page.getByRole("link", { name: /Draft a plan with AI/ }).click();
  await expect(page).toHaveURL(/\/app\/plans\/draft$/);
  const consent = page.getByRole("region", { name: "Before your first draft" });
  await expect(consent).toContainText("What is never sent");
  await expect(consent).toContainText("Your events’ names and dates");
  await consent.getByRole("button", { name: "Agree and continue" }).click();

  // Then the form, prefilled to end in the race's week.
  const form = page.getByRole("form", { name: "Draft a plan" });
  await expect(form).toBeVisible();
  await expect(consent).toHaveCount(0);
  await expect(page.getByTestId("draft-profile")).toContainText("Race · Tue, Thu, Sat");
  await expect(form.getByTestId("drafts-left")).toHaveText("5 drafts left today.");
  const weeks = Number(await form.getByRole("spinbutton", { name: "Weeks" }).inputValue());
  expect(weeks).toBeGreaterThanOrEqual(4);
  expect(weeks).toBeLessThanOrEqual(6);
  await form.getByRole("button", { name: "Draft plan" }).click();

  // The draft opens in the plan editor, marked for review.
  await expect(page).toHaveURL(/\/app\/plans\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Race plan (AI draft)", level: 1 })).toBeVisible();
  await expect(page.getByRole("note")).toContainText("Drafted by AI — review before applying.");
  await expect(page.getByText(new RegExp(`^${weeks} weeks · \\d+ workouts$`))).toBeVisible();

  // Apply it with the usual dialog, ending on the race.
  await page.getByRole("button", { name: "Apply to calendar" }).click();
  const apply = page.getByRole("dialog", { name: "Apply to calendar" });
  const placement = apply.getByRole("group", { name: "Place the plan" });
  await placement.getByRole("button", { name: "End on an event" }).click();
  await expect(apply.getByTestId("apply-to")).toContainText("E2E Draft Race", { timeout: 15_000 });
  await apply.getByRole("button", { name: /^Add \d+ workouts?$/ }).click();
  await expect(
    page.getByRole("dialog", { name: "Plan applied" }).getByTestId("apply-result"),
  ).toContainText(/^Added \d+ workouts?\./);

  // Back on the draft page, one of today's drafts is used.
  await page.goto("/app/plans/draft");
  await expect(page.getByTestId("drafts-left")).toHaveText("4 drafts left today.");
});

test("without a training profile, drafting asks for one first", async ({ page }) => {
  await page.goto("/app/plans/draft");
  await expect(page.getByRole("form", { name: "Draft a plan" })).toHaveCount(0);
  await page.getByRole("link", { name: "Fill in your training profile" }).click();
  await expect(page).toHaveURL(/\/app\/training-profile\?from=plan-draft$/);
  await expect(stepHeading(page, "Your goal")).toBeVisible();
});
