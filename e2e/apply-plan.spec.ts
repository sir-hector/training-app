import { config } from "dotenv";
import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
  type ViewportSize,
} from "@playwright/test";
import {
  E2E_USER2_ID,
  clearTestCoaching,
  clearTestPlans,
  clearTestWorkouts,
  coachSecondUser,
  createSecondUserSession,
  sessionStorageState,
} from "./test-user";

config({ path: [".env.local", ".env"], quiet: true });

// Far from "now" and from the other specs' months so the grid is stable.
const MONTH = "2032-05";
const MONDAY = "2032-05-03";
const THURSDAY = "2032-05-06";
const STUDENT_PATH = `/app/students/${E2E_USER2_ID}`;

test.beforeEach(async () => {
  await clearTestCoaching();
  await clearTestWorkouts();
  await clearTestPlans();
});

async function pickOption(page: Page, dialog: Locator, label: string, option: string) {
  await dialog.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function addPlanWorkout(page: Page, day: string, type: string) {
  await page.getByRole("button", { name: `Add workout to ${day}` }).click();
  const dialog = page.getByRole("dialog", { name: "Add plan workout" });
  await expect(dialog).toBeVisible();
  await pickOption(page, dialog, "Type", type);
  await dialog.getByRole("button", { name: "Add to plan" }).click();
  await expect(dialog).toBeHidden();
}

/** Create a 1-week plan (run Monday, gym Thursday) and stay on its page. */
async function createWeekPlan(page: Page, name: string) {
  await page.goto("/app/plans");
  await page.getByLabel("Plan name").fill(name);
  await page.getByLabel("Weeks").fill("1");
  await page.getByRole("button", { name: "Create plan" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await addPlanWorkout(page, "Week 1, Monday", "Run");
  await addPlanWorkout(page, "Week 1, Thursday", "Gym");
  await expect(page.getByText("1 week · 2 workouts")).toBeVisible();
}

async function studentPage(browser: Browser, baseURL: string, viewport: ViewportSize | null) {
  const context = await browser.newContext({
    storageState: sessionStorageState(await createSecondUserSession(), baseURL),
    viewport,
  });
  return { context, page: await context.newPage() };
}

const cellOn = (page: Page, iso: string) =>
  page.getByRole("gridcell", { name: new RegExp(`^${iso},`) });

test("trainer applies a 1-week plan to a student → the student sees the assigned workouts", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  await coachSecondUser();
  await createWeekPlan(page, "E2E student block");

  await page.getByRole("button", { name: "Apply to calendar" }).click();
  const apply = page.getByRole("dialog", { name: "Apply to calendar" });
  // Defaults to the trainer's own calendar.
  await expect(
    apply.getByRole("combobox", { name: "Whose calendar" }).locator("[data-slot=select-value]"),
  ).toHaveText("Me");
  await expect(apply).toContainText("to your calendar");
  await pickOption(page, apply, "Whose calendar", "E2E Student");
  await expect(apply).toContainText("to E2E Student’s calendar");
  await apply.getByLabel("Start date").fill(MONDAY);
  await expect(apply.getByTestId("apply-from")).toHaveText("Mon 3 May 2032");
  await expect(apply.getByText("Checking E2E Student’s calendar…")).toBeHidden({
    timeout: 15_000,
  });
  await expect(apply.getByTestId("apply-count")).toHaveText("2 workouts over 1 week");
  await apply.getByRole("button", { name: "Add 2 workouts" }).click();

  const applied = page.getByRole("dialog", { name: "Plan applied" });
  await expect(applied.getByTestId("apply-result")).toHaveText(
    "Added 2 workouts to E2E Student’s calendar. Mon 3 May 2032 to Sun 9 May 2032.",
  );
  await applied.getByRole("link", { name: "Open May 2032" }).click();

  // Lands on the student's calendar, with the workouts marked as assigned.
  await expect(page).toHaveURL(new RegExp(`${STUDENT_PATH}\\?month=${MONTH}$`));
  await expect(page.getByRole("heading", { name: "E2E Student", level: 1 })).toBeVisible();
  await expect(cellOn(page, MONDAY)).toHaveAccessibleName(`${MONDAY}, 1 workout`);
  await expect(cellOn(page, THURSDAY)).toHaveAccessibleName(`${THURSDAY}, 1 workout`);
  await expect(cellOn(page, MONDAY).locator("[data-slot=workout-card]")).toHaveAttribute(
    "data-assigned",
    "true",
  );
  await expect(page.getByRole("gridcell", { name: /, [1-9]\d* workouts?$/ })).toHaveCount(2);

  // The trainer's own calendar stays empty.
  await page.goto(`/app?month=${MONTH}`);
  await expect(page.getByRole("gridcell", { name: /, [1-9]\d* workouts?$/ })).toHaveCount(0);

  // The student sees both, from the trainer.
  const { context, page: student } = await studentPage(browser, baseURL!, page.viewportSize());
  await student.goto(`/app?month=${MONTH}`);
  for (const iso of [MONDAY, THURSDAY]) {
    const card = cellOn(student, iso).locator("[data-slot=workout-card]");
    await expect(card).toHaveAttribute("data-assigned", "true");
    await expect(card).toContainText("from E2E Tester");
  }
  await context.close();

  // Applying again skips what the student already has.
  await page.goto("/app/plans");
  await page.getByRole("link", { name: /E2E student block/ }).click();
  await page.getByRole("button", { name: "Apply to calendar" }).click();
  await pickOption(page, apply, "Whose calendar", "E2E Student");
  await apply.getByLabel("Start date").fill(MONDAY);
  // The preview is a server round trip; give a cold dev server time.
  await expect(apply.getByTestId("apply-skipped")).toHaveText(
    "2 already on E2E Student’s calendar will be skipped.",
    { timeout: 15_000 },
  );
  await expect(apply.getByRole("button", { name: "Nothing to add" })).toBeDisabled();
});

test("without students the dialog has no calendar picker and applies to one's own calendar", async ({
  page,
}) => {
  await createWeekPlan(page, "E2E solo block");
  await page.getByRole("button", { name: "Apply to calendar" }).click();
  const apply = page.getByRole("dialog", { name: "Apply to calendar" });
  await expect(apply.getByRole("combobox", { name: "Whose calendar" })).toHaveCount(0);
  await apply.getByLabel("Start date").fill(MONDAY);
  await expect(apply.getByText("Checking your calendar…")).toBeHidden({ timeout: 15_000 });
  await apply.getByRole("button", { name: "Add 2 workouts" }).click();
  const applied = page.getByRole("dialog", { name: "Plan applied" });
  await expect(applied.getByTestId("apply-result")).toHaveText(
    "Added 2 workouts. Mon 3 May 2032 to Sun 9 May 2032.",
  );
  await applied.getByRole("link", { name: "Open May 2032" }).click();
  await expect(page).toHaveURL(new RegExp(`/app\\?month=${MONTH}$`));
  await expect(page.getByRole("gridcell", { name: /, [1-9]\d* workouts?$/ })).toHaveCount(2);
});
