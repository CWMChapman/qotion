import { randomUUID } from "node:crypto";
import { type BrowserContext, type Page, expect, test } from "@playwright/test";
import { type SignedIn, signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

const ROWS = 112;

async function post(context: BrowserContext, user: SignedIn, call: { path: string; data: object }): Promise<void> {
  const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
  const res = await context.request.post(`/api/v1/workspaces/${user.workspaceId}/${call.path}`, {
    headers: { Origin: origin, "X-TN-Account": String(user.accountIndex), "X-TN-User": user.userId, "Idempotency-Key": randomUUID() },
    data: call.data,
  });
  expect(res.ok(), await res.text()).toBe(true);
}

/** A full-page database with a number, a select and `count` titled rows ("Row 001"…). */
async function seed(page: Page, context: BrowserContext, count: number): Promise<void> {
  const user = await signIn(context, { email: uniqueEmail("cuj55"), name: "Table Keys Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.type("/database");
  const created = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/collections") && r.ok());
  await page.getByRole("option", { name: /Full-page database/i }).first().click();
  const bundle = (await (await created).json()) as { collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> };
  const base = `collections/${bundle.collection.id}`;
  const titleId = bundle.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  // Added through the UI, so the view shows them.
  // The view is saved after a debounce: the reload below must not beat the save that has both columns.
  const columnsSaved = page.waitForResponse((r) => {
    if (r.request().method() !== "PUT" || !r.url().includes("/views/") || !r.ok()) return false;
    const sent = r.request().postDataJSON() as { config?: { visible?: string[] } };
    return sent.config?.visible?.length === 3;
  });
  for (const label of ["Number", "Select"]) {
    await page.getByRole("button", { name: "+ Property" }).click();
    await page.locator(".prop-editor__type-menu").getByRole("button", { name: label, exact: true }).click();
    await expect(page.locator(".t-head").getByText(label, { exact: true })).toBeVisible({ timeout: 30_000 });
  }
  // One by one, so the row order is the title order.
  for (let i = 1; i <= count; i++) {
    await post(context, user, { path: `${base}/rows`, data: { props: { [titleId]: [{ text: `Row ${String(i).padStart(3, "0")}` }] } } });
  }
  await columnsSaved;
  await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();
  await page.reload();
  await expect(page.locator(".t-row.t-body")).toHaveCount(count, { timeout: 30_000 });
}

const rows = (page: Page) => page.locator(".t-row.t-body");

test("CUJ-55 table keys: arrows, Enter, Tab to OPEN, row +, tab title, header focus", async ({ page, context }) => {
  test.setTimeout(240_000);
  await seed(page, context, 4);

  const score = rows(page).nth(0).locator(".t-number .editable");
  await score.click();
  await expect(page.locator(".popover input, .popover textarea").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(score).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(rows(page).nth(2).locator(".t-number .editable")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".popover input, .popover textarea").first()).toBeFocused();
  await page.keyboard.type("77");
  await page.keyboard.press("Enter");
  await expect(rows(page).nth(2).locator(".t-number")).toHaveText("77");
  await expect(rows(page).nth(0).locator(".t-number")).toHaveText("");

  await rows(page).nth(1).locator(".t-title .editable").focus();
  await page.keyboard.press("Tab");
  await expect(page.locator(":focus")).toHaveText("OPEN");
  await expect(page.locator(":focus")).toBeVisible();

  await rows(page).nth(1).hover();
  await rows(page).nth(1).getByRole("button", { name: "Add row below" }).click();
  const input = page.getByRole("textbox", { name: "Row title" });
  await expect(input).toBeFocused();
  await page.keyboard.type("Inserted");
  await page.keyboard.press("Enter");
  await expect(input).toHaveCount(0);
  await expect(rows(page).nth(2)).toContainText("Inserted");

  const header = page.locator(".t-hcell", { hasText: "Number" });
  await header.click();
  await expect(page.getByRole("textbox", { name: "Rename property" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".popover")).toHaveCount(0);
  await expect(header).toBeFocused();
  await expect(header).toHaveCSS("outline-style", "none");
  await expect(header).toHaveCSS("box-shadow", "none");
  // Reached by keyboard, the same header does draw its ring.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(header).toBeFocused();
  await expect(header).not.toHaveCSS("box-shadow", "none");

  const title = page.getByRole("textbox", { name: "Page title" });
  await title.fill("Event Planner");
  await expect.poll(() => page.title()).toBe("Event Planner");
});

test("CUJ-55 table: opening and closing a peek does not block on 112 rows", async ({ page, context }) => {
  test.setTimeout(480_000);
  await seed(page, context, ROWS);
  await rows(page).nth(1).locator(".t-title").hover();
  await page.evaluate(() => {
    const seen: number[] = [];
    new PerformanceObserver((list) => seen.push(...list.getEntries().map((e) => e.duration))).observe({ type: "longtask" });
    Object.assign(window, { longTasks: seen });
  });
  await rows(page).nth(1).getByRole("button", { name: "OPEN" }).click();
  await expect(page.locator(".peek")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.keyboard.press("Escape");
  await expect(page.locator(".peek")).toHaveCount(0);
  const worst = await page.evaluate(() => Math.max(0, ...(window as unknown as { longTasks: number[] }).longTasks));
  expect(worst).toBeLessThanOrEqual(150);
});
