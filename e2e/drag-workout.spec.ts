import { config } from "dotenv";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { clearTestWorkouts, seedTestWorkout } from "./test-user";

config({ path: [".env.local", ".env"], quiet: true });

test.beforeEach(async () => {
  await clearTestWorkouts();
});

// Far from "now" and from the other specs' months so the grid is stable.
const MONTH = "2033-07";
const FROM = "2033-07-13";
const TO = "2033-07-15";

const cellOf = (page: Page, iso: string) =>
  page.getByRole("gridcell", { name: new RegExp(`^${iso},`) });

async function centre(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("not visible");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Mouse: press on the card, move past the few-pixel threshold, drop on the day. */
async function mouseDrag(page: Page, card: Locator, target: Locator) {
  const from = await centre(card);
  const to = await centre(target);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, from.y, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await expect(target).toHaveAttribute("data-drop-target", "true");
  await page.mouse.up();
}

/**
 * Touch: long-press the card, then drag it to the day. Playwright has no
 * touch-drag API, so this sends raw touch events over CDP (Chromium only).
 */
async function touchDrag(page: Page, card: Locator, target: Locator) {
  const cdp = await page.context().newCDPSession(page);
  const from = await centre(card);
  const to = await centre(target);
  const at = (x: number, y: number) => [{ x, y, id: 1 }];
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: at(from.x, from.y),
  });
  // Hold past the long-press delay before moving.
  await page.waitForTimeout(500);
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    const x = from.x + ((to.x - from.x) * i) / steps;
    const y = from.y + ((to.y - from.y) * i) / steps;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(x, y) });
    await page.waitForTimeout(16);
  }
  await expect(target).toHaveAttribute("data-drop-target", "true");
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

test("drag a done workout to another day: it moves, keeps done and feedback, survives a reload", async ({
  page,
}, testInfo) => {
  const touch = testInfo.project.use.hasTouch === true;
  await seedTestWorkout({ date: FROM, type: "run", notes: "easy 8k", doneWithEffort: 7 });
  await page.goto(`/app?month=${MONTH}`);
  await expect(page.getByRole("heading", { name: "July 2033" })).toBeVisible();

  const from = cellOf(page, FROM);
  const to = cellOf(page, TO);
  await expect(from).toHaveAccessibleName(`${FROM}, 1 workout`);
  const card = from.locator("[data-slot=workout-card]");

  if (touch) {
    // A plain tap still opens the workout (#58), and doesn't move it.
    await card.tap();
    const dialog = page.getByRole("dialog", { name: "Edit workout" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(from).toHaveAccessibleName(`${FROM}, 1 workout`);
    await touchDrag(page, card, to);
  } else {
    await mouseDrag(page, card, to);
  }

  // Moved at once, without opening the workout, and announced once saved.
  await expect(to).toHaveAccessibleName(`${TO}, 1 workout`);
  await expect(from).toHaveAccessibleName(`${FROM}, 0 workouts`);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: /^Moved Run to / })).toHaveText(
    "Moved Run to Friday 15 July.",
  );

  // Survives a reload, still done, feedback kept.
  await page.reload();
  const reloaded = cellOf(page, TO);
  await expect(reloaded).toHaveAccessibleName(`${TO}, 1 workout`);
  await expect(cellOf(page, FROM)).toHaveAccessibleName(`${FROM}, 0 workouts`);
  await expect(reloaded.getByRole("checkbox", { name: "Mark Run as not done" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(reloaded.getByRole("img", { name: "Effort 7 of 10" })).toBeVisible();
  await expect(reloaded.getByRole("button", { name: /^Edit Run: easy 8k/ })).toBeAttached();
});

test("the Date field in the dialog still moves a workout (keyboard path)", async ({ page }) => {
  await seedTestWorkout({ date: FROM, type: "run" });
  await page.goto(`/app?month=${MONTH}`);
  const from = cellOf(page, FROM);
  // Keyboard: focus the card's "Edit" button and open it with Enter.
  await from.getByRole("button", { name: /^Edit Run/ }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Edit workout" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Date").fill(TO);
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).toBeHidden();
  await expect(cellOf(page, TO)).toHaveAccessibleName(`${TO}, 1 workout`);
  await page.reload();
  await expect(cellOf(page, TO)).toHaveAccessibleName(`${TO}, 1 workout`);
  await expect(cellOf(page, FROM)).toHaveAccessibleName(`${FROM}, 0 workouts`);
});
