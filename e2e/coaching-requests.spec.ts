import { config } from "dotenv";
import { expect, test, type Page } from "@playwright/test";
import {
  clearTestCoaching,
  createSecondUserSession,
  E2E_USER_ID,
  sessionStorageState,
} from "./test-user";

config({ path: [".env.local", ".env"], quiet: true });

test.beforeEach(async () => {
  await clearTestCoaching();
});

const TRAINER_EMAIL = `${E2E_USER_ID}@test.invalid`;

/** On the settings page as the student: send a coaching request to `email`. */
async function sendRequest(student: Page, email: string) {
  await student.goto("/app/settings");
  await expect(student.getByText("You don't have a trainer.")).toBeVisible();
  await student.getByRole("textbox", { name: "Request a trainer by email" }).fill(email);
  await student.getByRole("button", { name: "Send request" }).click();
  await expect(student.getByText(`Request sent to ${email.trim().toLowerCase()}`)).toBeVisible();
}

test("request → badge → accept → both sides see it", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  // The trainer-to-be has neither students nor requests: no Students link.
  await page.goto("/app");
  await expect(page.getByRole("link", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Students" })).toHaveCount(0);

  const studentContext = await browser.newContext({
    storageState: sessionStorageState(await createSecondUserSession(), baseURL!),
    viewport: page.viewportSize(),
  });
  const student = await studentContext.newPage();

  // Your own address is refused; nothing else hints at who has an account.
  await student.goto("/app/settings");
  const emailField = student.getByRole("textbox", { name: "Request a trainer by email" });
  await emailField.fill(`${E2E_USER_ID}-student@test.invalid`);
  await student.getByRole("button", { name: "Send request" }).click();
  await expect(student.getByRole("main").getByRole("alert")).toContainText("your own email");

  // A request to an address nobody has looks exactly like any other.
  await sendRequest(student, `nobody-${E2E_USER_ID}@test.invalid`);
  await expect(student.getByRole("button", { name: "Send request" })).toHaveCount(0);
  await student.getByRole("button", { name: "Cancel request" }).click();
  await expect(student.getByRole("button", { name: "Send request" })).toBeVisible();
  await expect(student.getByText(/Request sent to/)).toHaveCount(0);

  // Now for real, with the address in a different case.
  await sendRequest(student, ` ${TRAINER_EMAIL.toUpperCase()} `);

  // The trainer sees Students with a badge, and the request on the page.
  await page.goto("/app");
  const studentsLink = page.getByRole("link", { name: "Students" });
  await expect(studentsLink).toBeVisible();
  await expect(studentsLink.getByTestId("requests-badge")).toHaveText(/^1/);
  await expect(studentsLink).toHaveAccessibleName(/1 pending request/);
  await studentsLink.click();
  await expect(page.getByRole("heading", { name: "Requests", level: 2 })).toBeVisible();
  const requests = page.getByRole("list", { name: "Coaching requests" });
  await expect(requests.getByText("E2E Student")).toBeVisible();
  await expect(requests.getByText(/asked \d+ \w+ \d{4}/)).toBeVisible();

  await page.getByRole("button", { name: "Accept request from E2E Student" }).click();
  await expect(page.getByRole("heading", { name: "Requests", level: 2 })).toHaveCount(0);
  const students = page.getByRole("list", { name: "Your students" });
  await expect(students.getByText("E2E Student")).toBeVisible();
  await expect(page.getByTestId("requests-badge")).toHaveCount(0);

  // The student sees the trainer in Settings, and no pending request.
  await student.goto("/app/settings");
  const trainerSection = student.getByRole("region", { name: "Trainer" });
  await expect(trainerSection.getByText("E2E Tester", { exact: true })).toBeVisible();
  await expect(trainerSection.getByText(/since \d+ \w+ \d{4}/)).toBeVisible();
  await expect(student.getByText(/Request sent to/)).toHaveCount(0);
  await studentContext.close();
});

test("decline: the request is gone for both, the student can ask again", async ({
  page,
  browser,
  baseURL,
}) => {
  const studentContext = await browser.newContext({
    storageState: sessionStorageState(await createSecondUserSession(), baseURL!),
    viewport: page.viewportSize(),
  });
  const student = await studentContext.newPage();
  await sendRequest(student, TRAINER_EMAIL);

  await page.goto("/app/students");
  await page.getByRole("button", { name: "Decline request from E2E Student" }).click();
  await expect(page.getByRole("heading", { name: "Requests", level: 2 })).toHaveCount(0);
  await expect(page.getByText("No students yet.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Students" })).toHaveCount(0);

  await student.goto("/app/settings");
  await expect(student.getByText("You don't have a trainer.")).toBeVisible();
  await expect(student.getByRole("button", { name: "Send request" })).toBeVisible();
  await studentContext.close();
});
