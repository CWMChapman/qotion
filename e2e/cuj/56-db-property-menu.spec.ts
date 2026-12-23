import { expect, type Page, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const header = (page: Page, name: string) => page.locator(".t-hcell").filter({ hasText: new RegExp(`^${name}$`) });
const saved = (page: Page, method: string, part: RegExp) =>
  page.waitForResponse((r) => r.request().method() === method && part.test(r.url()) && r.ok());

async function addProperty(page: Page, name: string, type: string): Promise<void> {
  await page.getByRole("button", { name: "+ Property" }).click();
  await expect(page.getByRole("textbox", { name: "New property name" })).toBeFocused();
  await page.keyboard.type(name);
  const viewSaved = saved(page, "PUT", /\/views\//);
  await page.locator(".prop-editor__type-menu").getByRole("button", { name: type, exact: true }).click();
  await viewSaved;
  await expect(header(page, name)).toBeVisible();
}

test("CUJ-56 property menus: names, option editor, errors", async ({ page, context }) => {
  test.setTimeout(120_000);
  const user = await signIn(context, { email: uniqueEmail("cuj56"), name: "Menu Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.type("/database");
  await page.getByRole("option", { name: /Full-page database/i }).first().click();
  await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();
  await addProperty(page, "Notes", "Text");
  await addProperty(page, "Score", "Number");
  await addProperty(page, "Stage", "Select");

  // Header menu: every item has an icon (or spacer), so labels share one left edge; the name is selected.
  await header(page, "Notes").click();
  const rename = page.getByRole("textbox", { name: "Rename property" });
  await expect(rename).toBeFocused();
  const lefts = await page.getByRole("menuitem").evaluateAll((items) =>
    items.map((item) => {
      const range = document.createRange();
      const text = [...item.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()).at(-1) as Text;
      range.setStart(text, text.data.length - text.data.trimStart().length);
      range.setEnd(text, text.data.length);
      return range.getBoundingClientRect().left;
    }),
  );
  expect(lefts.length).toBeGreaterThan(6);
  expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThanOrEqual(1);
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Edit property" })).toBeFocused();

  // A name another property has is refused, whatever its case.
  await rename.fill("score");
  await expect(page.getByText("A property with this name already exists")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".popover")).toHaveCount(0);
  await expect(header(page, "Notes")).toBeVisible();

  // Options: add one, recolour it from the editor, and see the cell follow.
  await header(page, "Stage").click();
  await page.getByRole("menuitem", { name: "Edit property" }).click();
  await page.getByRole("button", { name: "Add an option" }).click();
  const added = saved(page, "PUT", /\/properties\//);
  await page.getByRole("textbox", { name: "New option name" }).fill("Draft");
  await page.keyboard.press("Enter");
  await added;
  // A second option, dragged by its handle above the first one.
  const addedSecond = saved(page, "PUT", /\/properties\//);
  await page.getByRole("textbox", { name: "New option name" }).fill("Later");
  await page.keyboard.press("Enter");
  await addedSecond;
  const optionRows = page.locator(".prop-editor__option");
  await expect(optionRows).toHaveText(["Draft", "Later"]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: "New option name" })).toHaveCount(0);
  const from = await optionRows.nth(1).getByRole("button", { name: "Drag to reorder" }).boundingBox();
  const to = await optionRows.nth(0).boundingBox();
  if (from === null || to === null) throw new Error("no option boxes");
  const reordered = saved(page, "PUT", /\/properties\//);
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, to.y + to.height / 2, { steps: 5 });
  await page.mouse.up();
  await reordered;
  await expect(optionRows).toHaveText(["Later", "Draft"]);
  await page.keyboard.press("Escape");
  await expect(page.locator(".popover")).toHaveCount(0);
  const createdRow = saved(page, "POST", /\/rows$/);
  await page.locator(".t-new").click();
  await createdRow;
  const names = await page.locator(".t-head .t-hname").allTextContents();
  const cell = page.locator(".t-row.t-body").first().locator(".t-cell").nth(names.indexOf("Stage"));
  await cell.locator(".editable").click();
  await expect(page.getByText("Select an option or create one")).toBeVisible();
  const picked = saved(page, "PATCH", /\/rows\//);
  await page.locator(".option-row .menu-item").filter({ hasText: "Draft" }).click();
  await picked;

  await header(page, "Stage").click();
  await page.getByRole("menuitem", { name: "Edit property" }).click();
  await page.locator(".prop-editor__option").filter({ hasText: "Draft" }).hover();
  await page.locator(".prop-editor__option").filter({ hasText: "Draft" }).getByRole("button", { name: "Option actions" }).click();
  await page.getByRole("menuitem", { name: "Green" }).click();
  await expect(cell.locator(".pill")).toHaveClass(/pill--green/);
  await page.keyboard.press("Escape");
  await expect(page.locator(".popover")).toHaveCount(0);

  // Renaming from the cell popover renames it everywhere.
  await cell.locator(".editable").click();
  await page.locator(".option-row").filter({ hasText: "Draft" }).hover();
  await page.locator(".option-row").filter({ hasText: "Draft" }).getByRole("button", { name: "Option actions" }).click();
  const renamed = saved(page, "PUT", /\/properties\//);
  await page.getByRole("textbox", { name: "Option name" }).fill("Final");
  await page.keyboard.press("Enter");
  await renamed;
  await expect(cell.locator(".pill")).toHaveText("Final");
  await page.keyboard.press("Escape");

  // A formula that reads itself says so under the input, with no raw code and no banner.
  await addProperty(page, "Calc", "Formula");
  await header(page, "Calc").click();
  await page.getByRole("menuitem", { name: "Edit property" }).click();
  await page.getByRole("textbox", { name: "Formula" }).fill('prop("Calc") + 1');
  await page.getByRole("button", { name: "Save formula" }).click();
  await expect(page.locator(".prop-editor__error")).toHaveText("A formula cannot reference itself");
  await expect(page.getByText("(VALIDATION_FAILED)")).toHaveCount(0);
  await expect(page.locator(".db-notice")).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Two equal failures share one banner.
  await page.route(/\/properties(\?|$)/, (route) => (route.request().method() === "POST" ? route.fulfill({ status: 500, body: "" }) : route.continue()));
  for (const name of ["One", "Two"]) {
    await page.getByRole("button", { name: "+ Property" }).click();
    await page.getByRole("textbox", { name: "New property name" }).fill(name);
    await page.locator(".prop-editor__type-menu").getByRole("button", { name: "Text", exact: true }).click();
  }
  await expect(page.locator(".db-notice")).toHaveCount(1);
  await expect(page.locator(".db-notice")).toContainText("Could not reach the server. Try again. ×2");
  await page.unroute(/\/properties(\?|$)/);

  // Peek label menu: no "Hide" item, and the property can be duplicated.
  const row = page.locator(".t-row.t-body").first();
  await row.locator(".t-title").hover();
  await row.getByRole("button", { name: "OPEN" }).click();
  const props = page.locator(".row-header");
  await props.getByRole("button", { name: "Notes", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Edit property" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /Hide/ })).toHaveCount(0);
  await expect(rename).toBeFocused();
  await page.keyboard.type("X");
  await expect(rename).toHaveValue("X");
  await rename.fill("Notes");
  await page.getByRole("menuitem", { name: "Duplicate property" }).click();
  await expect(props.getByRole("button", { name: "Notes 2", exact: true })).toBeVisible();
});
