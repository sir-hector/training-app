import { config } from "dotenv";
import { neon } from "@neondatabase/serverless";
import { expect, test, type Locator } from "@playwright/test";
import { format } from "date-fns";
import { addDaysIso } from "../src/lib/workout-stats";
import { E2E_USER_ID, clearTestCheckins } from "./test-user";

config({ path: [".env.local", ".env"], quiet: true });

test.beforeEach(async () => {
  await clearTestCheckins();
});

// The page computes "today" in the browser's timezone (cookie set on first
// load); the browser and this test run on the same machine.
const today = format(new Date(), "yyyy-MM-dd");
const yesterday = addDaysIso(today, -1);

const scale = (dialog: Locator, name: string) => dialog.getByRole("radiogroup", { name });
const chosen = (dialog: Locator, group: string) =>
  scale(dialog, group).getByRole("radio", { checked: true });

test("check in today → dot on the calendar → reload prefilled → edit → remove", async ({
  page,
}) => {
  await page.goto("/app");
  const todayCell = page.getByRole("gridcell", { name: new RegExp(`^${today},`) });
  await expect(todayCell).not.toHaveAccessibleName(/checked in/);

  // Header button opens today's check-in.
  await page.getByRole("button", { name: "Check in" }).click();
  const dialog = page.getByRole("dialog", { name: "Check in" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Date")).toHaveValue(today);
  await expect(dialog.getByLabel("Date")).toHaveAttribute("max", today);
  await expect(dialog.getByText("· today")).toBeVisible();

  // Nothing filled in: the server refuses an empty check-in.
  await dialog.getByRole("button", { name: "Save check-in" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Record at least one value.");

  await scale(dialog, "Sleep").getByRole("radio", { name: "Good" }).click();
  await scale(dialog, "Energy").getByRole("radio", { name: "Great" }).click();
  await scale(dialog, "Soreness").getByRole("radio", { name: "None" }).click();
  await dialog.getByLabel("Weight (kg)").fill("72.5");
  await dialog.getByRole("button", { name: "Save check-in" }).click();
  await expect(dialog).toBeHidden();

  // The day shows a dot and says so to assistive tech.
  await expect(todayCell).toHaveAccessibleName(/checked in$/);
  const dot = todayCell.getByRole("button", { name: `Edit check-in for ${today}` });
  await expect(dot).toBeVisible();

  // Reload: still there, and the header button opens it prefilled.
  await page.reload();
  await page.getByRole("button", { name: "Check in" }).click();
  const edit = page.getByRole("dialog", { name: "Edit check-in" });
  await expect(edit).toBeVisible();
  await expect(chosen(edit, "Sleep")).toHaveAccessibleName("Good");
  await expect(chosen(edit, "Energy")).toHaveAccessibleName("Great");
  await expect(chosen(edit, "Soreness")).toHaveAccessibleName("None");
  await expect(edit.getByLabel("Weight (kg)")).toHaveValue("72.5");

  // Edit: worse sleep, drop the weight.
  await scale(edit, "Sleep").getByRole("radio", { name: "Poor" }).click();
  await edit.getByLabel("Weight (kg)").fill("");
  await edit.getByRole("button", { name: "Save check-in" }).click();
  await expect(edit).toBeHidden();

  // The dot on the day opens the same check-in with the edit applied.
  await page.reload();
  await page
    .getByRole("gridcell", { name: new RegExp(`^${today},`) })
    .getByRole("button", { name: `Edit check-in for ${today}` })
    .click();
  const again = page.getByRole("dialog", { name: "Edit check-in" });
  await expect(chosen(again, "Sleep")).toHaveAccessibleName("Poor");
  await expect(chosen(again, "Energy")).toHaveAccessibleName("Great");
  await expect(again.getByLabel("Weight (kg)")).toHaveValue("");

  // Remove it.
  await again.getByRole("button", { name: "Remove check-in" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(again).toBeHidden();
  await expect(
    page.getByRole("gridcell", { name: new RegExp(`^${today},`) }),
  ).not.toHaveAccessibleName(/checked in/);
});

test("a past day can be recorded from the header by changing the date", async ({ page }) => {
  await page.goto("/app");
  await page.getByRole("button", { name: "Check in" }).click();
  const dialog = page.getByRole("dialog", { name: "Check in" });
  await dialog.getByLabel("Date").fill(yesterday);
  await scale(dialog, "Energy").getByRole("radio", { name: "Low" }).click();
  await dialog.getByRole("button", { name: "Save check-in" }).click();
  await expect(dialog).toBeHidden();

  // Yesterday may be in last month: navigate there if the dot isn't on screen.
  const cell = page.getByRole("gridcell", { name: new RegExp(`^${yesterday},`) });
  if ((await cell.count()) === 0) {
    await page.getByRole("link", { name: "Previous month" }).click();
  }
  await expect(cell).toHaveAccessibleName(/checked in$/);

  // Switching the date in the dialog loads that day's values.
  await page.getByRole("button", { name: "Check in" }).click();
  const fresh = page.getByRole("dialog", { name: "Check in" });
  await expect(chosen(fresh, "Energy")).toHaveCount(0);
  await fresh.getByLabel("Date").fill(yesterday);
  const loaded = page.getByRole("dialog", { name: "Edit check-in" });
  await expect(chosen(loaded, "Energy")).toHaveAccessibleName("Low");
});

// Ten days ending today. Weight is skipped on one day so the rolling average
// window holds a gap; sleep rises, energy is flat, soreness falls, so each
// readiness chart reports a different trend.
const SEED = Array.from({ length: 10 }, (_, i) => {
  const daysAgo = 9 - i;
  return {
    date: addDaysIso(today, -daysAgo),
    weightKg: daysAgo === 5 ? null : [70, 70.4, 70.2, 70.8, 70.6, 71, 70.9, 71.3, 71.1, 71.5][i],
    sleep: daysAgo >= 7 ? 2 : 4,
    energy: 3,
    soreness: daysAgo >= 7 ? 4 : 2,
  };
});

async function seedCheckins() {
  const sql = neon(process.env.DATABASE_URL!);
  for (const c of SEED) {
    await sql`insert into daily_checkins (user_id, date, weight_kg, sleep, energy, soreness)
      values (${E2E_USER_ID}, ${c.date}, ${c.weightKg}, ${c.sleep}, ${c.energy}, ${c.soreness})`;
  }
}

const dayLabel = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${d.getUTCDate()} ${d.toLocaleString("en-US", { month: "short", timeZone: "UTC" })}`;
};

test("stats page charts weight and readiness trends for seeded check-ins", async ({ page }) => {
  await seedCheckins();
  await page.goto("/app/stats");

  // Weight: summary in the accessible name, per-day numbers in the table.
  const weight = page.getByRole("img", { name: /^Body weight over the last 8 weeks/ });
  await expect(weight).toHaveAccessibleName(
    new RegExp(`9 entries, latest 71.5 kg on ${dayLabel(today)}, 7-day average 71.1 kg`),
  );
  const weightFigure = page.locator("figure", { has: weight });
  await weightFigure.getByText("Show as table").click();
  const weightTable = page.getByRole("table", { name: "Body weight by day" });
  await expect(weightTable.getByRole("row")).toHaveCount(10); // header + 9 days
  await expect(
    weightTable.getByRole("row", { name: new RegExp(`^${dayLabel(today)}\\b`) }).getByRole("cell"),
  ).toHaveText(["71.5", "71.1"]);
  await expect(
    weightTable
      .getByRole("row", { name: new RegExp(`^${dayLabel(addDaysIso(today, -9))}\\b`) })
      .getByRole("cell"),
  ).toHaveText(["70", "70"]);

  // Readiness: one chart per scale, each with its own trend.
  const readiness = page.getByRole("region", { name: "Readiness" });
  await expect(readiness.getByRole("img", { name: /^Sleep over/ })).toHaveAccessibleName(
    /10 entries, average 3.4 of 5 \(1 is poor, 5 is great\)\. Trending up: 4 this week vs 2 the week before/,
  );
  await expect(readiness.getByRole("img", { name: /^Energy over/ })).toHaveAccessibleName(
    /average 3 of 5 .*Steady: 3 this week vs 3 the week before/,
  );
  await expect(readiness.getByRole("img", { name: /^Soreness over/ })).toHaveAccessibleName(
    /average 2.6 of 5 .*Trending down: 2 this week vs 4 the week before/,
  );
  await expect(readiness.getByText("Trending up: 4 this week vs 2 the week before")).toBeVisible();
  await expect(
    readiness.getByText("Trending down: 2 this week vs 4 the week before"),
  ).toBeVisible();

  const sleepFigure = readiness.locator("figure", { hasText: /^Sleep/ });
  await sleepFigure.getByText("Show as table").click();
  const sleepTable = page.getByRole("table", { name: "Sleep by day" });
  await expect(sleepTable.getByRole("row")).toHaveCount(11); // header + 10 days
  await expect(
    sleepTable.getByRole("row", { name: new RegExp(`^${dayLabel(today)}\\b`) }).getByRole("cell"),
  ).toHaveText(["Good (4)"]);
});

test("stats page invites a first check-in when there is none", async ({ page }) => {
  await page.goto("/app/stats");
  await expect(page.getByText("No weight recorded in the last 8 weeks.")).toBeVisible();
  const readiness = page.getByRole("region", { name: "Readiness" });
  await expect(readiness.getByText("No check-ins yet.")).toBeVisible();
  await readiness.getByRole("link", { name: "Record a check-in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("button", { name: "Check in" })).toBeVisible();
});
