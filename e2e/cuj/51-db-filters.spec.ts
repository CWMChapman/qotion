import { randomUUID } from "node:crypto";
import { type BrowserContext, type Page, expect, test } from "@playwright/test";
import { type SignedIn, signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

const headers = (user: SignedIn) => ({ "X-TN-Account": String(user.accountIndex), "X-TN-User": user.userId });

async function post(context: BrowserContext, user: SignedIn, call: { path: string; data: object }): Promise<void> {
  const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
  const res = await context.request.post(`/api/v1/workspaces/${user.workspaceId}/${call.path}`, {
    headers: { Origin: origin, ...headers(user), "Idempotency-Key": randomUUID() },
    data: call.data,
  });
  expect(res.ok(), await res.text()).toBe(true);
}

/** A full-page database with a "Score" number, a "Kind" select and three rows scored -5, 1 and 2. */
async function seed(page: Page, context: BrowserContext): Promise<void> {
  const user = await signIn(context, { email: uniqueEmail("cuj51"), name: "Filter Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("button", { name: "New page in General" }).click();
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.type("/database");
  const created = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/collections") && r.ok());
  await page.getByRole("option", { name: /Full-page database/i }).first().click();
  const bundle = (await (await created).json()) as { collection: { id: string } };
  const base = `collections/${bundle.collection.id}`;
  await post(context, user, { path: `${base}/properties`, data: { name: "Score", type: "number", config: { format: "number" } } });
  await post(context, user, { path: `${base}/properties`, data: { name: "Kind", type: "select", config: { options: [{ id: randomUUID(), name: "Post", color: "blue" }] } } });
  const res = await context.request.get(`/api/v1/workspaces/${user.workspaceId}/${base}`, { headers: headers(user) });
  const after = (await res.json()) as { properties: Array<{ def: { id: string; name: string } }> };
  const scoreId = after.properties.find((p) => p.def.name === "Score")?.def.id ?? "";
  for (const score of [-5, 1, 2]) await post(context, user, { path: `${base}/rows`, data: { props: { [scoreId]: score } } });
  await page.reload();
  await expect(page.locator(".t-row.t-body")).toHaveCount(3, { timeout: 20_000 });
}

const rows = (page: Page) => page.locator(".t-row.t-body");
const focusedLabel = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("aria-label"));

test.describe("CUJ-51 database filter rules", () => {
  test("searchable Filter by, a rule waits for its value, and the number field takes what is typed", async ({ page, context }) => {
    test.setTimeout(90_000);
    await seed(page, context);
    await page.locator(".view-tools").getByRole("button", { name: "Filter" }).click();
    const chip = page.locator(".filter-bar").getByRole("button", { name: "Filter", exact: true });
    const search = page.getByRole("textbox", { name: "Filter by…" });
    // A view without rules may open the property list from the toolbar icon alone.
    if (!(await search.isVisible())) await chip.click();
    await expect(search).toBeFocused();
    await search.fill("zzz");
    await expect(page.getByText("No results")).toBeVisible();
    await search.fill("Sco");
    await search.press("Enter");

    const value = page.getByRole("textbox", { name: "Value" });
    await expect(value).toBeFocused();
    expect(await focusedLabel(page)).toBe("Value");
    await expect(value).toHaveValue("");
    await expect(rows(page)).toHaveCount(3);
    const property = page.locator(".rule-edit").getByRole("button", { name: "Property" });
    expect(Math.abs(((await value.boundingBox())?.y ?? 0) - ((await property.boundingBox())?.y ?? 99))).toBeLessThanOrEqual(1);

    await value.pressSequentially("-5");
    await expect(value).toHaveValue("-5");
    await expect(rows(page)).toHaveCount(1);
    await value.press("End");
    await value.press("Backspace");
    await value.press("Backspace");
    await expect(value).toHaveValue("");
    await expect(rows(page)).toHaveCount(3);
    await value.pressSequentially("2");
    await value.press("ControlOrMeta+a");
    await value.pressSequentially("1.0");
    await expect(value).toHaveValue("1.0");
    await expect(rows(page)).toHaveCount(1);

    // A second rule from "+ Add rule" takes the focus too.
    await page.getByRole("button", { name: "+ Add rule" }).click();
    await expect(page.locator(".rule-edit")).toHaveCount(2);
    await expect(page.locator(".rule-edit").nth(1).locator("input")).toBeFocused();
  });

  test("Quick filter by is searchable and works from the keyboard", async ({ page, context }) => {
    test.setTimeout(90_000);
    await seed(page, context);
    await page.locator(".view-tools").getByRole("button", { name: "Filter" }).click();
    // The rule popover may have opened with the toolbar icon; close it first.
    if (await page.getByRole("textbox", { name: "Filter by…" }).isVisible()) await page.keyboard.press("Escape");
    const bar = page.locator(".filter-bar");
    await bar.getByRole("button", { name: "Quick filter" }).click();
    await expect(page.getByRole("textbox", { name: "Quick filter by" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name: "Kind" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(bar.getByRole("button", { name: /^Kind/ })).toBeVisible();
  });
});
