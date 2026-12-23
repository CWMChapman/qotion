import { randomUUID } from "node:crypto";
import { type BrowserContext, type Locator, type Page, expect, test } from "@playwright/test";
import { type SignedIn, signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

interface Bundle {
  collection: { id: string };
  properties: Array<{ def: { id: string; type: string } }>;
  views: Array<{ version: number; config: { id: string; visible: string[] } & Record<string, unknown> }>;
}

async function headers(user: SignedIn, ifMatch?: number): Promise<Record<string, string>> {
  const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
  return {
    Origin: origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "Idempotency-Key": randomUUID(),
    ...(ifMatch === undefined ? {} : { "If-Match": String(ifMatch) }),
  };
}

/** A full-page database with `rows` titled rows and `extra` visible text columns after the title. */
async function seed(page: Page, context: BrowserContext, { rows, extra }: { rows: number; extra: number }): Promise<void> {
  const user = await signIn(context, { email: uniqueEmail("cuj125"), name: "Table Layout Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.type("/database");
  const created = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/collections") && r.ok());
  await page.getByRole("option", { name: /Full-page database/i }).first().click();
  const bundle = (await (await created).json()) as Bundle;
  await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();

  const api = `/api/v1/workspaces/${user.workspaceId}`;
  const collection = `${api}/collections/${bundle.collection.id}`;
  const titleId = bundle.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  for (let i = 1; i <= extra; i++) {
    const res = await context.request.post(`${collection}/properties`, { headers: await headers(user), data: { name: `Col ${i}`, type: "text" } });
    expect(res.ok(), await res.text()).toBe(true);
  }
  for (let i = 1; i <= rows; i++) {
    const res = await context.request.post(`${collection}/rows`, { headers: await headers(user), data: { props: { [titleId]: [{ text: `Row ${i}` }] } } });
    expect(res.ok(), await res.text()).toBe(true);
  }
  if (extra > 0) {
    const read = await context.request.get(collection, { headers: await headers(user) });
    const fresh = (await read.json()) as Bundle;
    const view = fresh.views[0]!;
    const visible = fresh.properties.map((p) => p.def.id);
    const put = await context.request.put(`${api}/views/${view.config.id}`, { headers: await headers(user, view.version), data: { config: { ...view.config, visible } } });
    expect(put.ok(), await put.text()).toBe(true);
  }
  await page.reload();
  await expect(page.locator(".t-row.t-body")).toHaveCount(rows, { timeout: 30_000 });
}

async function box(target: Locator) {
  await expect(target).toBeVisible();
  const found = await target.boundingBox();
  if (found === null) throw new Error("no box");
  return found;
}

const rows = (page: Page) => page.locator(".t-row.t-body");

test("CUJ-125 row buttons sit in the gutter and still work", async ({ page, context }) => {
  test.setTimeout(120_000);
  await seed(page, context, { rows: 3, extra: 0 });
  const row = rows(page).first();
  const cell = await box(row.locator(".t-title"));
  const text = await box(row.locator(".t-title .text-value"));
  expect(text.x - cell.x).toBeLessThanOrEqual(34);
  const headerIcon = await box(page.locator(".t-htitle .t-hicon"));
  const rowIcon = await box(row.locator(".t-title .row-icon"));
  expect(Math.abs(headerIcon.x - rowIcon.x)).toBeLessThanOrEqual(2);

  await row.hover();
  const handle = row.getByRole("button", { name: "Row actions", exact: true });
  await expect(handle).toHaveCSS("opacity", "1");
  const handleBox = await box(handle);
  expect(handleBox.x + handleBox.width).toBeLessThanOrEqual(cell.x);
  expect(Math.abs(handleBox.y + handleBox.height / 2 - (cell.y + cell.height / 2))).toBeLessThanOrEqual(2);
  await handle.click();
  await expect(page.getByRole("menuitem", { name: "Move to Trash" })).toBeVisible();
  await page.keyboard.press("Escape");

  await row.hover();
  await row.getByRole("button", { name: "Add row below" }).click();
  await expect(page.getByRole("textbox", { name: /^(Row title|Title of new page)$/ })).toBeFocused({ timeout: 30_000 });
});

test('CUJ-125 the header "+" adds a property and scrolls the new column into view', async ({ page, context }) => {
  test.setTimeout(180_000);
  await seed(page, context, { rows: 1, extra: 19 });
  await expect(page.locator(".t-head .t-hname")).toHaveCount(20);
  await expect(page.locator(".view-bar").getByRole("button", { name: "+ Property" })).toHaveCount(0);

  await page.locator(".t-head").getByRole("button", { name: "+ Property" }).click();
  await page.getByRole("textbox", { name: "New property name" }).fill("Zeta");
  await page.keyboard.press("Enter");
  const zeta = page.locator(".t-hcell", { hasText: "Zeta" });
  await expect(zeta).toBeVisible({ timeout: 30_000 });
  const scroller = page.locator(".table-scroll");
  await expect
    .poll(async () => {
      const outer = await box(scroller);
      const inner = await box(zeta);
      return inner.x >= outer.x && inner.x + inner.width <= outer.x + outer.width + 0.5;
    })
    .toBe(true);
});

for (const extra of [0, 12]) test(`CUJ-125 the row open in the peek is marked and follows Next (${extra} extra columns)`, async ({ page, context }) => {
  test.setTimeout(150_000);
  await seed(page, context, { rows: 30, extra });
  await page.setViewportSize({ width: 1300, height: 360 });
  // Short enough that the third row has to be scrolled to.
  const scroller = page.locator(".table-scroll");
  const scrollLeft = await scroller.evaluate((el) => el.scrollLeft);
  if (extra > 0) expect(await scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0);
  // The title cell, not the row: hovering a row wider than the scroller would scroll it sideways itself.
  await rows(page).first().locator(".t-title").hover();
  await rows(page).first().getByRole("button", { name: "OPEN" }).click();
  const marked = page.locator(".t-row.is-peeked");
  await expect(marked).toHaveCount(1);
  await expect(marked).toContainText("Row 1");
  const next = page.getByRole("button", { name: /^Next/ });
  await next.click();
  await expect(marked).toContainText("Row 2");
  await next.click();
  await expect(marked).toHaveCount(1);
  await expect(marked).toContainText("Row 3");
  await expect(marked).toBeInViewport();
  expect(await scroller.evaluate((el) => el.scrollLeft)).toBe(scrollLeft);
});
