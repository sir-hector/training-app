import { config } from "dotenv";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { clearTestWorkouts } from "./test-user";

config({ path: [".env.local", ".env"], quiet: true });

test.beforeEach(async () => {
  await clearTestWorkouts();
});

// Far from "now" and from the other specs' months so the grid is stable.
const MONTH = "2031-06";
const DAY = "2031-06-18";

/** Tap a card away from its done toggle (left edge on touch, right on desktop). */
async function openCard(card: Locator) {
  const box = await card.boundingBox();
  if (!box) throw new Error("workout card not visible");
  await card.click({ position: { x: box.width / 2, y: box.height / 2 } });
}

async function addRun(page: Page): Promise<Locator> {
  await page.goto(`/app?month=${MONTH}`);
  await expect(page.getByRole("heading", { name: "June 2031" })).toBeVisible();
  const cell = page.getByRole("gridcell", { name: new RegExp(`^${DAY},`) });
  await cell.click();
  const addDialog = page.getByRole("dialog", { name: "Add workout" });
  await addDialog.getByRole("combobox", { name: "Type" }).click();
  await page.getByRole("option", { name: "Run", exact: true }).click();
  await addDialog.getByRole("button", { name: "Add workout" }).click();
  await expect(addDialog).toBeHidden();
  return cell;
}

async function openEdit(page: Page, cell: Locator): Promise<Locator> {
  await openCard(cell.locator("[data-slot=workout-card]"));
  const dialog = page.getByRole("dialog", { name: "Edit workout" });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Wait for the feedback save to settle and report success. */
async function saved(dialog: Locator) {
  await expect(dialog.locator('[data-slot="workout-feedback"]:not([aria-busy])')).toBeVisible();
  await expect(dialog.locator('[data-slot="workout-feedback"]').getByRole("status")).toHaveText(
    "Saved",
  );
}

test("mark done → record feedback → badge and pain marker on the card → reload → clear", async ({
  page,
}) => {
  const cell = await addRun(page);
  const badge = cell.getByRole("img", { name: "Effort 7 of 10" });
  const marker = cell.getByRole("img", { name: "Pain reported: left knee" });

  // Not done yet: no "How did it go?" section.
  let dialog = await openEdit(page, cell);
  await expect(dialog.locator('[data-slot="workout-feedback"]')).toHaveCount(0);

  // One tap marks it done; the dialog stays open with the section expanded.
  await dialog.getByRole("button", { name: "Mark as done" }).click();
  await expect(dialog.getByText(/^Done on /)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "How did it go?" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  const effort = dialog.getByRole("radiogroup", { name: "Effort" });
  await expect(effort.getByRole("radio")).toHaveCount(10);
  await expect(dialog.getByText("easy")).toBeVisible();
  await expect(dialog.getByText("max")).toBeVisible();

  // The location field only appears once pain is switched on.
  await expect(dialog.getByRole("textbox", { name: "Where?" })).toHaveCount(0);
  await effort.getByRole("radio", { name: "7" }).click();
  await expect(effort.getByRole("radio", { name: "7" })).toBeChecked();
  await dialog.getByRole("spinbutton", { name: "Duration (min)" }).fill("45");
  const pain = dialog.getByRole("switch", { name: "Pain or injury" });
  await pain.click();
  await expect(pain).toBeChecked();
  await dialog.getByRole("textbox", { name: "Where?" }).fill("left knee");
  await dialog.getByRole("textbox", { name: "Feedback note" }).fill("Felt heavy");

  // Saves on its own button and keeps the dialog open.
  await dialog.getByRole("button", { name: "Save feedback" }).click();
  await saved(dialog);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  // The card shows an effort badge and a pain marker, each with a label.
  await expect(badge).toBeVisible();
  await expect(marker).toBeVisible();
  await expect(
    cell.getByRole("button", { name: "Edit Run (effort 7, pain)", includeHidden: true }),
  ).toBeAttached();

  // Persists across a reload and reopens filled in, collapsed with a summary.
  await page.reload();
  await expect(badge).toBeVisible();
  await expect(marker).toBeVisible();
  dialog = await openEdit(page, cell);
  const toggle = dialog.getByRole("button", { name: /^How did it go\?/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toContainText("Effort 7 · 45 min · Pain: left knee");
  await toggle.click();
  await expect(effort.getByRole("radio", { name: "7" })).toBeChecked();
  await expect(dialog.getByRole("spinbutton", { name: "Duration (min)" })).toHaveValue("45");
  await expect(pain).toBeChecked();
  await expect(dialog.getByRole("textbox", { name: "Where?" })).toHaveValue("left knee");
  await expect(dialog.getByRole("textbox", { name: "Feedback note" })).toHaveValue("Felt heavy");

  // Clearing: tap the selected effort again, empty the rest, switch pain off.
  await effort.getByRole("radio", { name: "7" }).click();
  await expect(effort.getByRole("radio", { name: "7" })).not.toBeChecked();
  await dialog.getByRole("spinbutton", { name: "Duration (min)" }).fill("");
  await pain.click();
  await expect(dialog.getByRole("textbox", { name: "Where?" })).toHaveCount(0);
  await dialog.getByRole("textbox", { name: "Feedback note" }).fill("");
  await dialog.getByRole("button", { name: "Save feedback" }).click();
  await saved(dialog);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(badge).toHaveCount(0);
  await expect(marker).toHaveCount(0);

  await page.reload();
  await expect(cell.getByRole("img")).toHaveCount(0);
});

test("rejects a duration out of range with a field error", async ({ page }) => {
  const cell = await addRun(page);
  const dialog = await openEdit(page, cell);
  await dialog.getByRole("button", { name: "Mark as done" }).click();
  const duration = dialog.getByRole("spinbutton", { name: "Duration (min)" });
  await duration.fill("2000");
  await dialog.getByRole("button", { name: "Save feedback" }).click();
  await expect(dialog.getByText("Duration must be between 1 and 1440 minutes")).toBeVisible();
  await expect(duration).toHaveAttribute("aria-invalid", "true");
  await expect(dialog).toBeVisible();
});

test("feedback survives un-marking done and shows again once re-marked", async ({ page }) => {
  const cell = await addRun(page);
  const badge = cell.getByRole("img", { name: "Effort 4 of 10" });

  let dialog = await openEdit(page, cell);
  await dialog.getByRole("button", { name: "Mark as done" }).click();
  await dialog
    .getByRole("radiogroup", { name: "Effort" })
    .getByRole("radio", { name: "4" })
    .click();
  await dialog.getByRole("button", { name: "Save feedback" }).click();
  await saved(dialog);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(badge).toBeVisible();

  // Un-marking closes the dialog (as before) and hides the badge...
  dialog = await openEdit(page, cell);
  await dialog.getByRole("button", { name: "Mark as not done" }).click();
  await expect(dialog).toBeHidden();
  const cardToggle = cell.getByRole("checkbox", { name: /^Mark Run as/ });
  await expect(cardToggle).toHaveAttribute("aria-checked", "false");
  await expect(cardToggle).not.toHaveAttribute("aria-busy", "true");
  await expect(badge).toHaveCount(0);

  // ...but the feedback is kept: re-marking done brings it back.
  await page.reload();
  await expect(badge).toHaveCount(0);
  // Wider screens tick the card's toggle; phones mark done in the dialog.
  if ((page.viewportSize()?.width ?? 0) < 640) {
    dialog = await openEdit(page, cell);
    await dialog.getByRole("button", { name: "Mark as done" }).click();
    await expect(dialog.getByText(/^Done on /)).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
  } else {
    await cell.getByRole("checkbox", { name: "Mark Run as done" }).click();
  }
  await expect(cell.getByRole("checkbox", { name: "Mark Run as not done" })).not.toHaveAttribute(
    "aria-busy",
    "true",
  );
  await expect(badge).toBeVisible();
  await page.reload();
  await expect(badge).toBeVisible();
  dialog = await openEdit(page, cell);
  await dialog.getByRole("button", { name: /^How did it go\?/ }).click();
  await expect(
    dialog.getByRole("radiogroup", { name: "Effort" }).getByRole("radio", { name: "4" }),
  ).toBeChecked();
});
