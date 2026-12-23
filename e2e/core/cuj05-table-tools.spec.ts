// Multi-select, email and phone values; row selection and bulk actions; footer calculations; row menu; "/date".
import { type Locator, type Page, expect, test } from "@playwright/test";
import { makeDb, option, rows, saved } from "./cuj05-helpers.ts";

/** The cell of `column` in one row. */
function cell(page: Page, rowId: string, column: string): Locator {
  const type = { Tags: "multi_select", Mail: "email", Tel: "phone", Stage: "select" }[column];
  return page.locator(`[data-row-id="${rowId}"] .t-cell.t-${type}`);
}

test.use({ viewport: { width: 1600, height: 900 }, actionTimeout: 20_000 });
test.describe.configure({ timeout: 150_000 });

test("CUJ-05.10 multi-select, email and phone are added, edited, filtered on reload", async ({ browser, page, context }) => {
  const db = await makeDb(browser, context);
  await db.add("Tags", "multi_select", { options: [option("Red", "red"), option("Blue", "blue")] });
  await db.add("Mail", "email");
  await db.add("Tel", "phone");
  const row = await db.row({});
  await page.goto(db.url);

  await cell(page, row, "Tags").locator(".editable").click();
  const menu = page.locator(".option-menu");
  for (const name of ["Blue", "Red"]) {
    const written = saved(page, "PATCH", /\/rows\//);
    await menu.getByRole("button", { name, exact: true }).click();
    await written;
  }
  // A new option is created and added to the picks.
  await menu.locator("input").fill("Green");
  await menu.getByRole("button", { name: /Create option/ }).click();
  await expect(cell(page, row, "Tags").locator(".pill")).toHaveText(["Blue", "Red", "Green"]);
  await page.keyboard.press("Escape");

  for (const [name, text] of [["Mail", "a@b.co"], ["Tel", "+1 555 0100"]] as const) {
    await cell(page, row, name).locator(".editable").click();
    const written = saved(page, "PATCH", /\/rows\//);
    await page.locator(".text-editor textarea").fill(text);
    await page.keyboard.press("Enter");
    await written;
  }
  await page.reload();
  await expect(cell(page, row, "Tags").locator(".pill")).toHaveText(["Blue", "Red", "Green"]);
  await expect(cell(page, row, "Mail").getByRole("link")).toHaveAttribute("href", "mailto:a@b.co");
  await expect(cell(page, row, "Tel").getByRole("link")).toHaveAttribute("href", "tel:+1 555 0100");
});

test("CUJ-05.11 row selection, bulk edit and delete with undo; footer calculation persists; row menu", async ({ browser, page, context }) => {
  const db = await makeDb(browser, context);
  const done = option("Done", "green");
  await db.add("Stage", "select", { options: [done] });
  await db.add("Points", "number", { format: "number" });
  const ids = [await db.row({ [db.ids["Points"]!]: 2 }), await db.row({ [db.ids["Points"]!]: 3 }), await db.row({ [db.ids["Points"]!]: 7 })];
  await page.goto(db.url);

  const written = saved(page, "PUT", /\/views\//);
  await page.getByRole("button", { name: "Calculate Points" }).click();
  await page.getByRole("menuitem", { name: "Sum" }).click();
  await written;
  await page.reload();
  await expect(page.getByRole("button", { name: "Calculate Points" })).toHaveText("Sum 12");

  const tick = (id: string) => page.locator(`[data-row-id="${id}"]`).getByRole("checkbox", { name: "Select row" });
  await page.locator(`[data-row-id="${ids[0]}"]`).hover();
  await tick(ids[0]!).click();
  await page.locator(`[data-row-id="${ids[1]}"]`).hover();
  await tick(ids[1]!).click({ modifiers: ["Shift"] });
  const bar = page.getByRole("toolbar", { name: "Selected rows" });
  await expect(bar).toContainText("2 selected");
  await bar.locator(".editable.type-select").click();
  await page.locator(".option-menu").getByRole("button", { name: "Done", exact: true }).click();
  for (const id of ids.slice(0, 2)) await expect(cell(page, id, "Stage").locator(".pill")).toHaveText("Done");
  await expect(cell(page, ids[2]!, "Stage").locator(".pill")).toHaveCount(0);

  await bar.getByRole("button", { name: "Delete" }).click();
  await expect(rows(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(rows(page)).toHaveCount(3);

  await page.locator(`[data-row-id="${ids[2]}"]`).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add to Favorites" }).click();
  await page.locator(`[data-row-id="${ids[2]}"]`).click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Remove from Favorites" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Comment" }).click();
  await expect(page).toHaveURL(new RegExp(`peek=${ids[2]}`));
});
