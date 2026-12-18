import { config } from "dotenv";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  E2E_USER2_ID,
  clearTestCoaching,
  clearTestEvents,
  clearTestPlans,
  clearTestWorkouts,
  coachSecondUser,
  seedTestEvent,
} from "./test-user";

config({ path: [".env.local", ".env"], quiet: true });

// Far from "now" and from the other specs' months so the grid is stable.
const MONTH = "2032-06";
// Race on Thursday 10 June 2032, in the week of Monday 7 June. A 2-week plan
// ending in that week starts on Monday 31 May.
const RACE_DAY = "2032-06-10";
const STUDENT_PATH = `/app/students/${E2E_USER2_ID}`;

test.beforeEach(async () => {
  await clearTestCoaching();
  await clearTestWorkouts();
  await clearTestPlans();
  await clearTestEvents();
});

async function pickOption(page: Page, dialog: Locator, label: string, option: string | RegExp) {
  await dialog.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option, exact: typeof option === "string" }).click();
}

async function addPlanWorkout(page: Page, day: string, type: string) {
  await page.getByRole("button", { name: `Add workout to ${day}` }).click();
  const dialog = page.getByRole("dialog", { name: "Add plan workout" });
  await expect(dialog).toBeVisible();
  await pickOption(page, dialog, "Type", type);
  await dialog.getByRole("button", { name: "Add to plan" }).click();
  await expect(dialog).toBeHidden();
}

/** A plan of `weeks` weeks with the given workouts; stays on its page. */
async function createPlan(page: Page, name: string, weeks: number, days: [string, string][]) {
  await page.goto("/app/plans");
  await page.getByLabel("Plan name").fill(name);
  await page.getByLabel("Weeks").fill(String(weeks));
  await page.getByRole("button", { name: "Create plan" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  for (const [day, type] of days) await addPlanWorkout(page, day, type);
}

/** Week 1 Monday run; race week: Tuesday run, Thursday (race day) gym, Saturday bike. */
const RACE_PLAN: [string, string][] = [
  ["Week 1, Monday", "Run"],
  ["Week 2, Tuesday", "Run"],
  ["Week 2, Thursday", "Gym"],
  ["Week 2, Saturday", "Bike"],
];

const cellOn = (page: Page, iso: string) =>
  page.getByRole("gridcell", { name: new RegExp(`^${iso},`) });

async function openEndOnEvent(page: Page) {
  await page.getByRole("button", { name: "Apply to calendar" }).click();
  const apply = page.getByRole("dialog", { name: "Apply to calendar" });
  const placement = apply.getByRole("group", { name: "Place the plan" });
  await placement.getByRole("button", { name: "End on an event" }).click();
  await expect(placement.getByRole("button", { name: "End on an event" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  return apply;
}

test("apply a plan to end on an event → its last workouts are in race week, none after race day", async ({
  page,
}) => {
  await seedTestEvent({ date: RACE_DAY, name: "E2E Spring Race" });
  await seedTestEvent({ date: "2032-09-26", name: "E2E Autumn Race" });
  await createPlan(page, "E2E race block", 2, RACE_PLAN);

  const apply = await openEndOnEvent(page);
  // Nearest upcoming event first.
  await expect(
    apply.getByRole("combobox", { name: "Event" }).locator("[data-slot=select-value]"),
  ).toHaveText("E2E Spring Race · Thu 10 Jun 2032");
  // The preview is a server round trip; give a cold dev server time.
  await expect(apply.getByTestId("apply-from")).toHaveText("Mon 31 May 2032", {
    timeout: 15_000,
  });
  await expect(apply.getByTestId("apply-to")).toHaveText("Thu 10 Jun 2032, E2E Spring Race");
  await expect(apply.getByTestId("apply-count")).toHaveText("3 workouts over 2 weeks");
  await expect(apply.getByTestId("apply-after-event")).toHaveText(
    "1 workout after race day is left out.",
  );
  await apply.getByRole("button", { name: "Add 3 workouts" }).click();

  const applied = page.getByRole("dialog", { name: "Plan applied" });
  await expect(applied.getByTestId("apply-result")).toHaveText(
    "Added 3 workouts. Mon 31 May 2032 to Thu 10 Jun 2032.",
  );
  // Opens the race's month.
  await applied.getByRole("link", { name: "Open June 2032" }).click();
  await expect(page).toHaveURL(new RegExp(`/app\\?month=${MONTH}$`));

  // Race week: Tuesday's run and race day's gym; nothing after race day.
  await expect(cellOn(page, "2032-06-08")).toHaveAccessibleName("2032-06-08, 1 workout");
  await expect(cellOn(page, RACE_DAY)).toHaveAccessibleName(`${RACE_DAY}, 1 workout, 1 event`);
  await expect(cellOn(page, "2032-06-12")).toHaveAccessibleName("2032-06-12, 0 workouts");
  // The first week's run, on Monday 31 May.
  await page.goto("/app?month=2032-05");
  await expect(cellOn(page, "2032-05-31")).toHaveAccessibleName("2032-05-31, 1 workout");
});

test("a trainer ends a plan on their student's event, picked read-only from the student's calendar", async ({
  page,
}) => {
  await coachSecondUser();
  await seedTestEvent({ date: RACE_DAY, name: "E2E Student Race", userId: E2E_USER2_ID });
  await seedTestEvent({ date: "2032-06-03", name: "E2E Trainer Race" });
  await createPlan(page, "E2E student race block", 2, RACE_PLAN);

  const apply = await openEndOnEvent(page);
  const event = apply.getByRole("combobox", { name: "Event" }).locator("[data-slot=select-value]");
  // Own events first; switching calendars offers that calendar's events.
  await expect(event).toHaveText("E2E Trainer Race · Thu 3 Jun 2032");
  await pickOption(page, apply, "Whose calendar", "E2E Student");
  await expect(event).toHaveText("E2E Student Race · Thu 10 Jun 2032");
  await expect(apply.getByTestId("apply-after-event")).toHaveText(
    "1 workout after race day is left out.",
    { timeout: 15_000 },
  );
  await apply.getByRole("button", { name: "Add 3 workouts" }).click();

  const applied = page.getByRole("dialog", { name: "Plan applied" });
  await expect(applied.getByTestId("apply-result")).toHaveText(
    "Added 3 workouts to E2E Student’s calendar. Mon 31 May 2032 to Thu 10 Jun 2032.",
  );
  await applied.getByRole("link", { name: "Open June 2032" }).click();
  await expect(page).toHaveURL(new RegExp(`${STUDENT_PATH}\\?month=${MONTH}$`));
  await expect(cellOn(page, RACE_DAY)).toHaveAccessibleName(`${RACE_DAY}, 1 workout, 1 event`);
  await expect(cellOn(page, RACE_DAY).locator("[data-slot=workout-card]")).toHaveAttribute(
    "data-assigned",
    "true",
  );
  await expect(cellOn(page, "2032-06-12")).toHaveAccessibleName("2032-06-12, 0 workouts");

  // The trainer's own calendar stays empty.
  await page.goto(`/app?month=${MONTH}`);
  await expect(page.getByRole("gridcell", { name: /, [1-9]\d* workouts?/ })).toHaveCount(0);
});

test("a plan longer than the time left is refused until the user starts this Monday instead", async ({
  page,
}) => {
  // About two weeks from now (2–4 weeks counting this one, whatever the
  // time zone): a 6-week plan doesn't fit.
  const soon = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await seedTestEvent({ date: soon, name: "E2E Soon Race" });
  await createPlan(page, "E2E long block", 6, [
    ["Week 1, Monday", "Run"],
    ["Week 6, Monday", "Run"],
  ]);

  const apply = await openEndOnEvent(page);
  const refusal = apply.getByTestId("apply-too-long");
  await expect(refusal).toContainText(
    /This plan needs 6 weeks; E2E Soon Race is in [234] weeks\./,
    {
      timeout: 15_000,
    },
  );
  await expect(apply.getByRole("button", { name: "Add workouts" })).toBeDisabled();

  await refusal.getByRole("checkbox", { name: /Start this Monday instead/ }).check();
  await expect(apply.getByTestId("apply-before-start")).toHaveText(
    "1 workout in the plan’s first weeks is left out.",
    { timeout: 15_000 },
  );
  await apply.getByRole("button", { name: "Add 1 workout" }).click();
  await expect(
    page.getByRole("dialog", { name: "Plan applied" }).getByTestId("apply-result"),
  ).toContainText("Added 1 workout.");
});
