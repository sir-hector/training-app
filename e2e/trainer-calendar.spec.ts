import { config } from "dotenv";
import { neon } from "@neondatabase/serverless";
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
  E2E_USER_ID,
  clearTestCoaching,
  clearTestWorkouts,
  coachSecondUser,
  createSecondUserSession,
  sessionStorageState,
} from "./test-user";

config({ path: [".env.local", ".env"], quiet: true });

// Far from "now" and from the other specs' months so the grid is stable.
const MONTH = "2032-03";
const DAY = "2032-03-17";
const STUDENT_PATH = `/app/students/${E2E_USER2_ID}`;

test.beforeEach(async () => {
  await clearTestCoaching();
  await clearTestWorkouts();
  await coachSecondUser();
});

/** Tap a card away from its done toggle (left edge on touch, right on desktop). */
async function openCard(card: Locator) {
  const box = await card.boundingBox();
  if (!box) throw new Error("workout card not visible");
  await card.click({ position: { x: box.width / 2, y: box.height / 2 } });
}

/** On the page's calendar (own or a student's), add a workout of `type` on DAY. */
async function addWorkout(page: Page, type: string, notes?: string): Promise<Locator> {
  const cell = page.getByRole("gridcell", { name: new RegExp(`^${DAY},`) });
  await cell.click();
  const dialog = page.getByRole("dialog", { name: "Add workout" });
  await dialog.getByRole("combobox", { name: "Type" }).click();
  await page.getByRole("option", { name: type, exact: true }).click();
  if (notes) await dialog.getByRole("textbox", { name: "Notes" }).fill(notes);
  await dialog.getByRole("button", { name: "Add workout" }).click();
  await expect(dialog).toBeHidden();
  return cell;
}

/** Put a workout on the second user's calendar, added by `createdBy`. */
async function seedStudentWorkout(createdBy: string, type: string, done = false) {
  await neon(process.env.DATABASE_URL!)`insert into workouts (user_id, created_by, date, type, done)
    values (${E2E_USER2_ID}, ${createdBy}, ${DAY}, ${type}::workout_type, ${done})`;
}

async function studentPage(browser: Browser, baseURL: string, viewport: ViewportSize | null) {
  const context = await browser.newContext({
    storageState: sessionStorageState(await createSecondUserSession(), baseURL),
    viewport,
  });
  return { context, page: await context.newPage() };
}

test('trainer adds an assigned workout → student sees "from" and marks it done → trainer sees it done, no toggle', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);

  // Students list → the student's calendar, with the banner and tabs.
  await page.goto("/app/students");
  await page
    .getByRole("list", { name: "Your students" })
    .getByRole("link", { name: "E2E Student" })
    .click();
  await expect(page).toHaveURL(new RegExp(`${STUDENT_PATH}$`));
  const banner = page.locator("[data-slot=student-banner]");
  await expect(banner).toContainText("Viewing E2E Student’s calendar");
  await expect(banner.getByRole("link", { name: "Back to mine" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "E2E Student", level: 1 })).toBeVisible();
  // No check-in button on someone else's calendar.
  await expect(page.getByRole("button", { name: "Check in" })).toHaveCount(0);

  // Month links stay on the student's page.
  await page.goto(`${STUDENT_PATH}?month=${MONTH}`);
  await expect(page.getByRole("heading", { name: "March 2032" })).toBeVisible();
  await page.getByRole("button", { name: "Next month" }).click();
  await expect(page).toHaveURL(new RegExp(`${STUDENT_PATH}\\?month=2032-04$`));
  await expect(page.getByRole("heading", { name: "April 2032" })).toBeVisible();
  await page.goto(`${STUDENT_PATH}?month=${MONTH}`);

  // The trainer adds an assigned workout and can edit it; no done toggle.
  const cell = await addWorkout(page, "Run", "easy 5k");
  const card = cell.locator("[data-slot=workout-card]");
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAttribute("data-assigned", "true");
  await expect(card.getByRole("checkbox")).toHaveCount(0);
  await openCard(card);
  const edit = page.getByRole("dialog", { name: "Edit workout" });
  await expect(edit).toBeVisible();
  await expect(edit.getByRole("button", { name: "Mark as done" })).toHaveCount(0);
  await expect(edit.getByRole("button", { name: "Delete" })).toBeVisible();
  await edit.getByRole("textbox", { name: "Notes" }).fill("easy 5k, then strides");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();

  // The trainer's own calendar stays empty.
  await page.goto(`/app?month=${MONTH}`);
  await expect(page.getByRole("gridcell", { name: `${DAY}, 0 workouts` })).toBeVisible();

  // The student sees it, marked as from the trainer, and marks it done.
  const { context, page: student } = await studentPage(browser, baseURL!, page.viewportSize());
  await student.goto(`/app?month=${MONTH}`);
  const studentCell = student.getByRole("gridcell", { name: new RegExp(`^${DAY},`) });
  const studentCard = studentCell.locator("[data-slot=workout-card]");
  await expect(studentCard).toHaveAttribute("data-assigned", "true");
  await expect(studentCard).toContainText("from E2E Tester");
  await openCard(studentCard);
  const studentDialog = student.getByRole("dialog", { name: "Edit workout" });
  await expect(studentDialog).toContainText("from E2E Tester");
  await expect(studentDialog.getByRole("textbox", { name: "Notes" })).toHaveValue(
    "easy 5k, then strides",
  );
  await studentDialog.getByRole("button", { name: "Mark as done" }).click();
  await expect(studentDialog.getByText(/^Done/)).toBeVisible();
  await student.keyboard.press("Escape");
  await expect(studentDialog).toBeHidden();
  // The card flips optimistically; a reload proves the server has it.
  await student.reload();
  await expect(studentCard).toHaveAttribute("data-done", "true");
  await context.close();

  // The trainer sees it done, with no way to change that.
  await page.goto(`${STUDENT_PATH}?month=${MONTH}`);
  await expect(card).toHaveAttribute("data-done", "true");
  await expect(card.getByRole("img", { name: "Run done" })).toBeVisible();
  await expect(card.getByRole("checkbox")).toHaveCount(0);
  await openCard(card);
  await expect(edit).toBeVisible();
  await expect(edit.getByText(/^Done/)).toBeVisible();
  await expect(edit.getByRole("button", { name: /Mark as/ })).toHaveCount(0);
});

test("a student-created workout opens read-only for the trainer; stats have no weight chart", async ({
  page,
}) => {
  await seedStudentWorkout(E2E_USER2_ID, "gym");
  await page.goto(`${STUDENT_PATH}?month=${MONTH}`);
  const cell = page.getByRole("gridcell", { name: new RegExp(`^${DAY},`) });
  const card = cell.locator("[data-slot=workout-card]");
  await expect(card).toHaveCount(1);
  await expect(card).not.toHaveAttribute("data-assigned", "true");
  await openCard(card);
  const readOnly = page.getByRole("dialog", { name: "Workout", exact: true });
  await expect(readOnly).toBeVisible();
  await expect(readOnly.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  await expect(readOnly.getByRole("button", { name: "Delete" })).toHaveCount(0);
  await expect(readOnly.getByRole("button", { name: /Mark as/ })).toHaveCount(0);
  await expect(readOnly.getByRole("combobox", { name: "Type" })).toBeDisabled();
  await readOnly.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(readOnly).toBeHidden();

  // Stats tab: the student's numbers, without a weight chart.
  await page
    .getByRole("navigation", { name: "E2E Student's pages" })
    .getByRole("link", { name: "Stats" })
    .click();
  await expect(page).toHaveURL(new RegExp(`${STUDENT_PATH}/stats$`));
  await expect(page.locator("[data-slot=student-banner]")).toContainText(
    "Viewing E2E Student’s calendar",
  );
  await expect(page.getByRole("heading", { name: "Readiness" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Weight/ })).toHaveCount(0);

  // Back to mine.
  await page.getByRole("link", { name: "Back to mine" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("heading", { name: "Training", level: 1 })).toBeVisible();
});

test("only the student's active trainer gets the pages; everyone else gets a 404", async ({
  page,
  browser,
  baseURL,
}) => {
  // The trainer's own id isn't a student page, and the student can't open
  // the trainer's calendar.
  expect((await page.goto(`/app/students/${E2E_USER_ID}`))?.status()).toBe(404);
  const { context, page: student } = await studentPage(browser, baseURL!, page.viewportSize());
  expect((await student.goto(`/app/students/${E2E_USER_ID}`))?.status()).toBe(404);
  expect((await student.goto(STUDENT_PATH))?.status()).toBe(404);
  await context.close();

  // Ending the relationship closes the pages at once.
  await page.goto(STUDENT_PATH);
  await expect(page.getByRole("heading", { name: "E2E Student", level: 1 })).toBeVisible();
  await clearTestCoaching();
  expect((await page.goto(STUDENT_PATH))?.status()).toBe(404);
  expect((await page.goto(`${STUDENT_PATH}/stats`))?.status()).toBe(404);
});
