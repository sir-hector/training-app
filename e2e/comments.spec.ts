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
const MONTH = "2032-09";
const DAY = "2032-09-15";
const STUDENT_PATH = `/app/students/${E2E_USER2_ID}`;

test.beforeEach(async () => {
  // Comments and read markers cascade with the workouts.
  await clearTestCoaching();
  await clearTestWorkouts();
  await coachSecondUser();
});

/** A workout on the student's calendar on DAY, added by `createdBy`. */
async function seedStudentWorkout(createdBy: string) {
  await neon(process.env.DATABASE_URL!)`insert into workouts (user_id, created_by, date, type)
    values (${E2E_USER2_ID}, ${createdBy}, ${DAY}, ${"run"}::workout_type)`;
}

async function studentPage(browser: Browser, baseURL: string, viewport: ViewportSize | null) {
  const context = await browser.newContext({
    storageState: sessionStorageState(await createSecondUserSession(), baseURL),
    viewport,
  });
  return { context, page: await context.newPage() };
}

function cardOn(page: Page): Locator {
  return page
    .getByRole("gridcell", { name: new RegExp(`^${DAY},`) })
    .locator("[data-slot=workout-card]");
}

/** Tap a card away from its done toggle. */
async function openCard(card: Locator) {
  const box = await card.boundingBox();
  if (!box) throw new Error("workout card not visible");
  await card.click({ position: { x: box.width / 2, y: box.height / 2 } });
}

/** The open workout dialog, whatever its title (trainer read-only or editable). */
function workoutDialog(page: Page): Locator {
  return page.getByRole("dialog").filter({ has: page.locator("[data-slot=workout-comments]") });
}

async function post(dialog: Locator, text: string) {
  const comments = dialog.locator("[data-slot=workout-comments]");
  await expect(comments.getByText("Loading comments…")).toBeHidden();
  await comments.getByRole("textbox", { name: "Add a comment" }).fill(text);
  await comments.getByRole("button", { name: "Post" }).click();
  await expect(
    comments.locator("[data-slot=workout-comment]").filter({ hasText: text }),
  ).toBeVisible();
  await expect(comments.getByRole("textbox", { name: "Add a comment" })).toHaveValue("");
}

async function close(page: Page, dialog: Locator) {
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

test("trainer comments → student sees the unread dot, opens it, replies → the trainer sees the reply as unread", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  // Student-created: the trainer can't edit it, but can comment on it.
  await seedStudentWorkout(E2E_USER2_ID);

  // The trainer opens it (read-only) and comments.
  await page.goto(`${STUDENT_PATH}?month=${MONTH}`);
  const card = cardOn(page);
  await expect(card).toHaveCount(1);
  await expect(card.locator("[data-slot=comment-badge]")).toHaveCount(0);
  await openCard(card);
  const dialog = workoutDialog(page);
  await expect(page.getByRole("dialog", { name: "Workout", exact: true })).toBeVisible();
  await expect(dialog.getByText("No comments yet.")).toBeVisible();
  await post(dialog, "Drop 5 kg next time");
  const mine = dialog.locator("[data-slot=workout-comment]");
  await expect(mine).toHaveCount(1);
  await expect(mine).toContainText("E2E Tester");
  await expect(mine).toContainText("just now");
  await expect(mine.getByRole("button", { name: "Delete your comment" })).toBeVisible();
  await close(page, dialog);
  // The trainer's own comment is never unread for them.
  const badge = card.locator("[data-slot=comment-badge]");
  await expect(badge).toHaveAccessibleName("1 comment");
  await expect(badge).not.toHaveAttribute("data-unread", "true");

  // The student sees the count and the unread dot.
  const { context, page: student } = await studentPage(browser, baseURL!, page.viewportSize());
  await student.goto(`/app?month=${MONTH}`);
  const studentCard = cardOn(student);
  const studentBadge = studentCard.locator("[data-slot=comment-badge]");
  await expect(studentBadge).toHaveAccessibleName("1 comment, unread");
  await expect(studentBadge).toHaveAttribute("data-unread", "true");
  await expect(studentBadge.locator("[data-slot=unread-dot]")).toBeVisible();

  // Opening it marks it read; they reply.
  await openCard(studentCard);
  const studentDialog = workoutDialog(student);
  await expect(student.getByRole("dialog", { name: "Edit workout" })).toBeVisible();
  const thread = studentDialog.locator("[data-slot=workout-comment]");
  await expect(thread).toHaveCount(1);
  await expect(thread).toContainText("E2E Tester");
  await expect(thread).toContainText("Drop 5 kg next time");
  // Only their own comments can be deleted.
  await expect(thread.getByRole("button", { name: "Delete your comment" })).toHaveCount(0);
  await post(studentDialog, "Felt my knee on rep 3");
  await expect(thread).toHaveCount(2);
  await close(student, studentDialog);
  await expect(studentBadge).toHaveAccessibleName("2 comments");
  await expect(studentBadge).not.toHaveAttribute("data-unread", "true");
  // The dot stays cleared after a reload: the server has the read.
  await student.reload();
  await expect(studentBadge).toHaveAccessibleName("2 comments");
  await expect(studentBadge.locator("[data-slot=unread-dot]")).toHaveCount(0);
  await context.close();

  // The trainer sees the reply as unread; opening it clears the dot.
  await page.reload();
  await expect(badge).toHaveAccessibleName("2 comments, unread");
  await expect(badge.locator("[data-slot=unread-dot]")).toBeVisible();
  await openCard(card);
  await expect(dialog.locator("[data-slot=workout-comment]")).toHaveText([
    /E2E Tester.*Drop 5 kg next time/,
    /E2E Student.*Felt my knee on rep 3/,
  ]);
  await close(page, dialog);
  await expect(badge).toHaveAccessibleName("2 comments");
  await page.reload();
  await expect(badge).toHaveAccessibleName("2 comments");
});

test("each side deletes only their own comment; after the relationship ends the trainer's comments stay", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  await seedStudentWorkout(E2E_USER_ID);

  // The trainer posts twice and deletes one.
  await page.goto(`${STUDENT_PATH}?month=${MONTH}`);
  const card = cardOn(page);
  await openCard(card);
  const dialog = workoutDialog(page);
  await post(dialog, "Easy pace");
  await post(dialog, "typo");
  const thread = dialog.locator("[data-slot=workout-comment]");
  await expect(thread).toHaveCount(2);
  await thread
    .filter({ hasText: "typo" })
    .getByRole("button", { name: "Delete your comment" })
    .click();
  await expect(thread).toHaveCount(1);
  await expect(thread).toContainText("Easy pace");
  await close(page, dialog);
  await expect(card.locator("[data-slot=comment-badge]")).toHaveAccessibleName("1 comment");

  // The relationship ends: the trainer loses the page, the comment stays with their name.
  await clearTestCoaching();
  expect((await page.goto(STUDENT_PATH))?.status()).toBe(404);
  // The thread route says "not found" too, whichever calendar the request names.
  const [{ id }] = await neon(process.env.DATABASE_URL!)`select id from workouts
    where user_id = ${E2E_USER2_ID} and date = ${DAY}`;
  const threadUrl = `/app/api/workouts/${id}/comments`;
  expect((await page.request.post(threadUrl, { data: { owner: E2E_USER2_ID } })).status()).toBe(
    404,
  );
  expect((await page.request.post(threadUrl, { data: {} })).status()).toBe(404);

  const { context, page: student } = await studentPage(browser, baseURL!, page.viewportSize());
  await student.goto(`/app?month=${MONTH}`);
  await openCard(cardOn(student));
  const studentThread = workoutDialog(student).locator("[data-slot=workout-comment]");
  await expect(studentThread).toHaveCount(1);
  await expect(studentThread).toContainText("E2E Tester");
  await expect(studentThread).toContainText("Easy pace");
  await expect(studentThread.getByRole("button", { name: "Delete your comment" })).toHaveCount(0);
  await context.close();
});
