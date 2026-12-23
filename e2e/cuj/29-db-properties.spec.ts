import { expect, type Page, type Response, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const header = (page: Page, name: string) => page.locator(".t-hcell").filter({ hasText: new RegExp(`^${name}$`) });
const headerNames = (page: Page) => page.locator(".t-head .t-hname").allTextContents();
const saved = (page: Page, method: string, part: RegExp) =>
  page.waitForResponse((r) => r.request().method() === method && part.test(r.url()) && r.ok());

// The root package cannot import @tn/core, so check the one field used and fail here if the response shape changes.
async function propertyId(response: Response): Promise<string> {
  const body = (await response.json()) as { property?: { def?: { id?: unknown } } };
  const id = body.property?.def?.id;
  if (typeof id !== "string") throw new Error(`no property.def.id in the response of ${response.url()}`);
  return id;
}

async function addProperty(page: Page, name: string, type: string): Promise<void> {
  await page.getByRole("button", { name: "+ Property" }).click();
  await expect(page.getByRole("textbox", { name: "New property name" })).toBeFocused();
  await page.keyboard.type(name);
  const viewSaved = saved(page, "PUT", /\/views\//);
  await page.locator(".prop-editor__type-menu").getByRole("button", { name: type, exact: true }).click();
  await viewSaved;
  await expect(header(page, name)).toBeVisible();
}

test("CUJ-29 database properties: add, header menu, reorder, sticky header, row page", async ({ page, context }) => {
  test.setTimeout(120_000);
  const user = await signIn(context, { email: uniqueEmail("cuj29"), name: "Props Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.type("/database");
  await page.getByRole("option", { name: /Full-page database/i }).first().click();
  await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();

  // Add popover: Escape closes it without moving the table.
  const budgetAdded = saved(page, "POST", /\/properties$/);
  await addProperty(page, "Budget", "Number");
  const budgetId = await propertyId(await budgetAdded);
  const top = (await page.locator(".t-head").boundingBox())?.y;
  await page.getByRole("button", { name: "+ Property" }).click();
  await expect(page.getByRole("textbox", { name: "New property name" })).toBeVisible();
  expect((await page.locator(".t-head").boundingBox())?.y).toBe(top);
  await page.keyboard.press("Escape");
  await expect(page.locator(".popover")).toHaveCount(0);
  expect((await page.locator(".t-head").boundingBox())?.y).toBe(top);

  // A click outside closes it too.
  await page.getByRole("button", { name: "+ Property" }).click();
  await expect(page.getByRole("textbox", { name: "New property name" })).toBeVisible();
  await page.mouse.click(1200, 650);
  await expect(page.locator(".popover")).toHaveCount(0);

  // Rename from the header; it survives a reload.
  await addProperty(page, "Brief", "Text");
  await header(page, "Brief").click();
  const renamed = saved(page, "PUT", /\/properties\//);
  await page.getByRole("textbox", { name: "Rename property" }).fill("Summary");
  await page.keyboard.press("Enter");
  const summaryId = await propertyId(await renamed);
  await page.reload();
  await expect(header(page, "Summary")).toBeVisible();

  // Duplicate copies the values; the copy is removed again.
  const createdRow = saved(page, "POST", /\/rows$/);
  await page.locator(".t-new").click();
  await createdRow;
  const cell = async (column: string) => page.locator(".t-row.t-body").first().locator(".t-cell").nth((await headerNames(page)).indexOf(column));
  await (await cell("Summary")).locator(".editable").click();
  await page.locator(".text-editor textarea").fill("carried over");
  const valueSaved = saved(page, "PATCH", /\/rows\//);
  await page.keyboard.press("Enter");
  await valueSaved;
  await header(page, "Summary").click();
  await page.getByRole("menuitem", { name: "Duplicate property" }).click();
  await expect(header(page, "Summary 2")).toBeVisible();
  await expect(await cell("Summary 2")).toContainText("carried over");
  await header(page, "Summary 2").click();
  await page.getByRole("menuitem", { name: "Delete property" }).click();
  await page.getByRole("dialog", { name: "Delete property?" }).getByRole("button", { name: "Delete" }).click();
  await expect(header(page, "Summary 2")).toHaveCount(0);

  // Drag Budget past Summary; the order survives a reload.
  const before = await headerNames(page);
  expect(before.indexOf("Budget")).toBeLessThan(before.indexOf("Summary"));
  const from = await header(page, "Budget").boundingBox();
  const to = await header(page, "Summary").boundingBox();
  if (from === null || to === null) throw new Error("no header boxes");
  // Earlier view writes can still be queued: wait for the one that carries the move (Budget after Summary).
  const moved = page.waitForResponse((r) => {
    if (r.request().method() !== "PUT" || !/\/views\/[^/]+$/.test(r.url()) || !r.ok()) return false;
    const visible = (r.request().postDataJSON() as { config?: { visible?: unknown } } | null)?.config?.visible;
    if (!Array.isArray(visible)) return false;
    const summaryAt = visible.indexOf(summaryId);
    return summaryAt >= 0 && visible.indexOf(budgetId) > summaryAt;
  });
  await page.mouse.move(from.x + 20, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width - 20, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await moved;
  await expect(page.locator(".popover")).toHaveCount(0);
  await page.reload();
  await expect(header(page, "Summary")).toBeVisible();
  const after = await headerNames(page);
  expect(after.indexOf("Budget")).toBeGreaterThan(after.indexOf("Summary"));

  // Hide drops one column; Edit property opens the editor; the title cannot be deleted.
  await header(page, "Budget").click();
  await page.getByRole("menuitem", { name: "Hide", exact: true }).click();
  await expect(page.locator(".t-head .t-hname")).toHaveCount(after.length - 1);
  await header(page, "Summary").click();
  await page.getByRole("menuitem", { name: "Edit property" }).click();
  await expect(page.getByRole("button", { name: "Property type" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(header(page, "Summary")).toBeFocused();
  await page.locator(".t-head .t-hcell").first().click();
  await expect(page.getByRole("menuitem", { name: "Edit property" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Delete property" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // The header stays put while the page scrolls.
  await page.setViewportSize({ width: 1280, height: 500 });
  for (let i = 0; i < 23; i++) {
    const created = saved(page, "POST", /\/rows$/);
    await page.locator(".t-new").click();
    await created;
  }
  await expect(page.locator(".t-row.t-body")).toHaveCount(24);
  await page.locator(".t-row.t-body").first().hover();
  await page.mouse.wheel(0, 500);
  const stuck = async () => Math.round((await page.locator(".t-head").boundingBox())?.y ?? -1);
  await expect.poll(stuck).toBeLessThan(100);
  const first = await stuck();
  await page.mouse.wheel(0, 150);
  await expect.poll(async () => (await page.locator(".t-row.t-body").first().boundingBox())?.y ?? 0).toBeLessThan(first - 150);
  await expect.poll(stuck).toBe(first);
  await page.mouse.wheel(0, -2000);

  // Row peek: keyboard editing, the label menu and "+ Add a property".
  const row = page.locator(".t-row.t-body").first();
  await row.locator(".t-title").hover();
  await row.getByRole("button", { name: "OPEN" }).click();
  const props = page.locator(".row-header");
  await expect(props).toBeVisible();
  const value = props.locator(".row-prop").filter({ hasText: "Summary" }).locator(".editable");
  await props.getByRole("button", { name: "Summary", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(value).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".text-editor textarea")).toBeFocused();
  await page.keyboard.press("Escape");
  await props.getByRole("button", { name: "Summary", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Edit property" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Delete property" }).click();
  await page.getByRole("dialog", { name: "Delete property?" }).getByRole("button", { name: "Delete" }).click();
  await expect(props.getByRole("button", { name: "Summary", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "+ Add a property" })).toBeVisible();
});
