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
import { format } from "date-fns";
import { addDaysIso, startOfWeekIso } from "../src/lib/workout-stats";
import {
  E2E_USER2_ID,
  E2E_USER_ID,
  clearTestCheckins,
  clearTestCoaching,
  clearTestWorkouts,
  coachSecondUser,
  createSecondUserSession,
  sessionStorageState,
} from "./test-user";

config({ path: [".env.local", ".env"], quiet: true });

const STUDENT_PATH = `/app/students/${E2E_USER2_ID}`;

// The pages compute "today" in the browser's timezone (cookie set on first
// load); the browser and this test run on the same machine.
const today = format(new Date(), "yyyy-MM-dd");
const day = (offset: number) => addDaysIso(today, offset);

test.beforeEach(async () => {
  await clearTestCoaching();
  await clearTestWorkouts();
  await clearTestCheckins();
  await coachSecondUser();
});

const sql = () => neon(process.env.DATABASE_URL!);

type SeedWorkout = {
  date: string;
  done?: boolean;
  effort?: number;
  duration?: number;
  pain?: boolean;
  painLocation?: string;
  note?: string;
};

/** Put workouts on the student's calendar, added by the student. */
async function seedWorkouts(rows: SeedWorkout[]) {
  const db = sql();
  for (const w of rows) {
    await db`insert into workouts
      (user_id, created_by, date, type, done, completed_at, effort, actual_duration_min, pain, pain_location, feedback_note)
      values (${E2E_USER2_ID}, ${E2E_USER2_ID}, ${w.date}, 'run'::workout_type, ${w.done ?? false},
        ${w.done ? new Date() : null}, ${w.effort ?? null}, ${w.duration ?? null},
        ${w.pain ?? false}, ${w.painLocation ?? null}, ${w.note ?? null})`;
  }
}

/** The student's check-ins: sleep, energy, soreness (and weight) per day. */
async function seedCheckins(
  rows: { date: string; sleep: number; energy: number; soreness: number; weight?: number }[],
) {
  const db = sql();
  for (const c of rows) {
    await db`insert into daily_checkins (user_id, date, weight_kg, sleep, energy, soreness)
      values (${E2E_USER2_ID}, ${c.date}, ${c.weight ?? null}, ${c.sleep}, ${c.energy}, ${c.soreness})`;
  }
}

async function studentPage(browser: Browser, baseURL: string, viewport: ViewportSize | null) {
  const context = await browser.newContext({
    storageState: sessionStorageState(await createSecondUserSession(), baseURL),
    viewport,
  });
  return { context, page: await context.newPage() };
}

/** Tap a card away from its done toggle (left edge on touch, right on desktop). */
async function openCard(card: Locator) {
  const box = await card.boundingBox();
  if (!box) throw new Error("workout card not visible");
  await card.click({ position: { x: box.width / 2, y: box.height / 2 } });
}

const studentRow = (page: Page) =>
  page.getByRole("list", { name: "Your students" }).locator("[data-slot=student-row]");

test("Students list: this week's count, last workout, and each flag from seeded data", async ({
  page,
}) => {
  const monday = startOfWeekIso(today);
  // Pain 3 days ago; readiness steady for two weeks then clearly down over
  // the last three check-ins; a workout planned this week and one done.
  await seedWorkouts([
    { date: day(-3), done: true, pain: true, painLocation: "left knee", effort: 6, duration: 40 },
    { date: day(-9), done: true, effort: 5, duration: 30 },
    { date: addDaysIso(monday, 6) },
  ]);
  await seedCheckins([
    ...[-16, -14, -12, -10, -8, -6, -4].map((d) => ({
      date: day(d),
      sleep: 4,
      energy: 4,
      soreness: 2,
    })),
    ...[-2, -1, 0].map((d) => ({ date: day(d), sleep: 2, energy: 2, soreness: 3 })),
  ]);

  await page.goto("/app/students");
  const row = studentRow(page);
  await expect(row).toHaveCount(1);
  await expect(row.getByRole("link", { name: "E2E Student" })).toBeVisible();
  // The workout 3 days ago is in this week only if today is Thursday or later.
  const doneThisWeek = day(-3) >= monday ? 1 : 0;
  await expect(row.locator("[data-slot=this-week]")).toHaveText(
    `${doneThisWeek} / ${doneThisWeek + 1}`,
  );
  await expect(row.locator("[data-slot=last-done]")).toHaveText(
    format(new Date(`${day(-3)}T12:00:00`), "d MMM"),
  );

  const flags = row.getByRole("list", { name: "Flags for E2E Student" });
  await expect(flags.getByRole("listitem")).toHaveCount(2);
  const pain = flags.locator("[data-flag=pain_reported]");
  await expect(pain).toHaveText("Pain reported: left knee, 3 days ago");
  await expect(pain).toHaveAttribute("title", "left knee, 3 days ago");
  await expect(flags.locator("[data-flag=readiness_dropping]")).toContainText("Readiness dropping");
  await expect(flags.locator("[data-flag=no_checkin]")).toHaveCount(0);
  // Flags fit the row even on a phone: the list is no wider than the card.
  const [card, list] = await Promise.all([row.boundingBox(), flags.boundingBox()]);
  expect(list!.x + list!.width).toBeLessThanOrEqual(card!.x + card!.width + 1);

  // Pain older than 7 days, readiness fine, no check-in for 6 days: only the third flag.
  await clearTestWorkouts();
  await clearTestCheckins();
  await seedWorkouts([{ date: day(-8), done: true, pain: true }]);
  await seedCheckins([{ date: day(-6), sleep: 4, energy: 4, soreness: 2 }]);
  await page.reload();
  await expect(flags.getByRole("listitem")).toHaveCount(1);
  await expect(flags.locator("[data-flag=no_checkin]")).toHaveText(
    "No check-in for 5 days: last check-in 6 days ago",
  );

  // A student who never checked in and reported nothing has no flags at all.
  await clearTestWorkouts();
  await clearTestCheckins();
  await page.reload();
  await expect(row).toHaveCount(1);
  await expect(row.getByRole("list", { name: "Flags for E2E Student" })).toHaveCount(0);
  await expect(row.locator("[data-slot=last-done]")).toHaveText("none yet");
});

test("weight chart hidden from the trainer until the student shares it", async ({
  page,
  browser,
  baseURL,
}) => {
  await seedCheckins([
    { date: day(-2), sleep: 4, energy: 4, soreness: 2, weight: 71.5 },
    { date: day(-1), sleep: 4, energy: 4, soreness: 2, weight: 71.9 },
  ]);

  await page.goto(`${STUDENT_PATH}/stats`);
  await expect(page.getByRole("heading", { name: "Readiness" })).toBeVisible();
  await expect(page.getByText("Training load per week")).toBeVisible();
  await expect(page.getByText("Body weight")).toHaveCount(0);
  // Not even in the HTML: the number never reaches the trainer's browser.
  expect(await page.content()).not.toContain("71.9");

  // The student turns sharing on in Settings.
  const { context, page: student } = await studentPage(browser, baseURL!, page.viewportSize());
  await student.goto("/app/settings");
  const toggle = student.getByRole("switch", { name: "Share body weight with E2E Tester" });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(student.getByText("They see your weight chart on your stats.")).toBeVisible();
  // The switch flips optimistically; wait for the save, then a reload proves it.
  await expect(student.getByRole("status")).toHaveText("Saved");
  await student.reload();
  await expect(
    student.getByRole("switch", { name: "Share body weight with E2E Tester" }),
  ).toBeChecked();

  // Now the trainer sees the chart, with the numbers.
  await page.reload();
  await expect(page.getByText("Body weight")).toBeVisible();
  await page
    .locator("details", {
      has: page.getByRole("table", { name: "Body weight by day", includeHidden: true }),
    })
    .locator("summary")
    .click();
  await expect(page.getByRole("table", { name: "Body weight by day" })).toContainText("71.9");

  // And off again.
  await student.getByRole("switch", { name: "Share body weight with E2E Tester" }).click();
  await expect(
    student.getByRole("switch", { name: "Share body weight with E2E Tester" }),
  ).not.toBeChecked();
  await expect(student.getByRole("status")).toHaveText("Saved");
  await student.reload();
  await expect(
    student.getByRole("switch", { name: "Share body weight with E2E Tester" }),
  ).not.toBeChecked();
  await context.close();
  await page.reload();
  await expect(page.getByText("Body weight")).toHaveCount(0);
  expect(await page.content()).not.toContain("71.9");

  // The trainer's own settings have no such switch (they have no trainer).
  await page.goto("/app/settings");
  await expect(page.getByRole("switch")).toHaveCount(0);
});

test("the trainer sees the student's feedback read-only in the workout dialog", async ({
  page,
}) => {
  await seedWorkouts([
    {
      date: day(-1),
      done: true,
      effort: 7,
      duration: 45,
      pain: true,
      painLocation: "left knee",
      note: "Felt heavy",
    },
  ]);
  await page.goto(`${STUDENT_PATH}?month=${today.slice(0, 7)}`);
  const cell = page.getByRole("gridcell", { name: new RegExp(`^${day(-1)},`) });
  const card = cell.locator("[data-slot=workout-card]");
  await expect(card.getByRole("img", { name: "Effort 7 of 10" })).toBeVisible();
  await openCard(card);
  const dialog = page.getByRole("dialog", { name: "Workout", exact: true });
  await expect(dialog).toBeVisible();
  const feedback = dialog.locator("[data-slot=workout-feedback]");
  await expect(feedback.getByRole("heading", { name: "How did it go?" })).toBeVisible();
  await expect(feedback).toContainText("Effort7 / 10");
  await expect(feedback).toContainText("Duration45 min");
  await expect(feedback).toContainText("Painleft knee");
  await expect(feedback).toContainText("NoteFelt heavy");
  // Nothing to change it with.
  await expect(feedback.getByRole("button")).toHaveCount(0);
  await expect(feedback.getByRole("radio")).toHaveCount(0);
  await expect(feedback.getByRole("switch")).toHaveCount(0);
  await expect(feedback.getByRole("textbox")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Save feedback" })).toHaveCount(0);
});
