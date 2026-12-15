import { config } from "dotenv";
import { expect, test, type Page } from "@playwright/test";
import { clearTestCoaching, createSecondUserSession, sessionStorageState } from "./test-user";

config({ path: [".env.local", ".env"], quiet: true });

test.beforeEach(async () => {
  await clearTestCoaching();
});

const INVITE_PATH = /\/invite\/[A-Za-z0-9_-]{43}$/;

/** On the settings page: create an invite link and return it. */
async function createInviteLink(page: Page): Promise<string> {
  await page.goto("/app/settings");
  await page.getByRole("button", { name: /Create (invite|another) link/ }).click();
  const link = page.getByRole("textbox", { name: "Invite link" });
  await expect(link).toBeVisible();
  const url = await link.inputValue();
  expect(url).toMatch(INVITE_PATH);
  await expect(page.getByText(/Works once, until \d+ \w+ \d{4}\./)).toBeVisible();
  return url;
}

test("invite → accept → both sides see it → end → gone", async ({ page, browser, baseURL }) => {
  // Two users, two browsers, several pages: well above the default budget.
  test.setTimeout(120_000);
  // The trainer-to-be has no students, so the header hides Students.
  await page.goto("/app");
  await expect(page.getByRole("link", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Students" })).toHaveCount(0);
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await expect(page.getByText("You don't have a trainer.")).toBeVisible();

  const inviteUrl = await createInviteLink(page);
  expect(inviteUrl.startsWith(baseURL!)).toBe(true);

  // Opening your own link is refused.
  await page.goto(inviteUrl);
  await expect(page.getByRole("main").getByRole("alert")).toContainText("your own invite link");

  // Signed out, the invite asks to sign in first (and keeps the token).
  const anonymous = await browser.newContext({ storageState: undefined });
  const anonPage = await anonymous.newPage();
  await anonPage.goto(inviteUrl);
  await expect(anonPage.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
  await expect(anonPage).toHaveURL(INVITE_PATH);
  await anonymous.close();

  // The second user accepts.
  const studentContext = await browser.newContext({
    storageState: sessionStorageState(await createSecondUserSession(), baseURL!),
    viewport: page.viewportSize(),
  });
  const student = await studentContext.newPage();
  await student.goto(inviteUrl);
  await expect(student.getByText("Let E2E Tester coach you?")).toBeVisible();
  await student.getByRole("button", { name: "Accept" }).click();
  await expect(student).toHaveURL(/\/app\/settings$/);
  const trainerSection = student.getByRole("region", { name: "Trainer" });
  await expect(trainerSection.getByText("E2E Tester", { exact: true })).toBeVisible();
  await expect(trainerSection.getByText(/since \d+ \w+ \d{4}/)).toBeVisible();

  // The link is spent, and a second trainer is refused while coached.
  await student.goto(inviteUrl);
  await expect(student.getByRole("main").getByRole("alert")).toContainText("already been used");
  const secondUrl = await createInviteLink(page);
  await student.goto(secondUrl);
  await expect(student.getByRole("main").getByRole("alert")).toContainText(
    "already have a trainer",
  );
  await student.getByRole("link", { name: "Open settings" }).click();
  await expect(student).toHaveURL(/\/app\/settings$/);

  // The trainer now sees Students in the header and the student in the list.
  await page.goto("/app/settings");
  await page.getByRole("link", { name: "Students" }).click();
  await expect(page.getByRole("heading", { name: "Students", level: 1 })).toBeVisible();
  const students = page.getByRole("list", { name: "Your students" });
  await expect(students.getByText("E2E Student")).toBeVisible();
  await expect(students.getByText(/since \d+ \w+ \d{4}/)).toBeVisible();

  // The trainer ends it, with a confirmation.
  await page.getByRole("button", { name: "End coaching with E2E Student" }).click();
  const dialog = page.getByRole("alertdialog", { name: "End coaching with E2E Student?" });
  await dialog.getByRole("button", { name: "End coaching" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("No students yet.")).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Past students" }).getByText("E2E Student"),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Students" })).toHaveCount(0);

  // The student sees it as history, and can accept the still-unused second link.
  await student.goto("/app/settings");
  await expect(student.getByText("You don't have a trainer.")).toBeVisible();
  await expect(
    student.getByRole("list", { name: "Past trainers" }).getByText("E2E Tester"),
  ).toBeVisible();
  await student.goto(secondUrl);
  await student.getByRole("button", { name: "Accept" }).click();
  await expect(student).toHaveURL(/\/app\/settings$/);

  // This time the student ends it.
  await student.getByRole("button", { name: "End coaching with E2E Tester" }).click();
  await student
    .getByRole("alertdialog", { name: "End coaching with E2E Tester?" })
    .getByRole("button", { name: "End coaching" })
    .click();
  await expect(student.getByText("You don't have a trainer.")).toBeVisible();
  await expect(
    student.getByRole("list", { name: "Past trainers" }).getByText("E2E Tester"),
  ).toHaveCount(2);
  await studentContext.close();

  await page.goto("/app/students");
  await expect(page.getByText("No students yet.")).toBeVisible();
});

test("declining an invite writes nothing", async ({ page, browser, baseURL }) => {
  const inviteUrl = await createInviteLink(page);
  const studentContext = await browser.newContext({
    storageState: sessionStorageState(await createSecondUserSession(), baseURL!),
    viewport: page.viewportSize(),
  });
  const student = await studentContext.newPage();
  await student.goto(inviteUrl);
  await student.getByRole("link", { name: "Decline" }).click();
  await expect(student).toHaveURL(/\/app$/);
  await student.goto("/app/settings");
  await expect(student.getByText("You don't have a trainer.")).toBeVisible();
  // The link is still usable.
  await student.goto(inviteUrl);
  await expect(student.getByText("Let E2E Tester coach you?")).toBeVisible();
  await studentContext.close();
});

test("a malformed invite link is a 404", async ({ page }) => {
  const response = await page.goto("/invite/not-a-token");
  expect(response?.status()).toBe(404);
});
