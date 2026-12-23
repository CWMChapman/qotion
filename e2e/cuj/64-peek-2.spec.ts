import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

async function seedDatabase(context: BrowserContext, user: SignedIn): Promise<string> {
  const headers = {
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
  };
  const tree = (await (await context.request.get(`/api/v1/workspaces/${user.workspaceId}/pages/tree`, { headers })).json()) as {
    teams: Array<{ id: string }>;
  };
  const res = await context.request.post(`/api/v1/workspaces/${user.workspaceId}/collections`, {
    headers: { ...headers, "X-TN-Mutation-Id": randomUUID() },
    data: { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Peek two" },
  });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { collection: { id: string } }).collection.id;
}

const peekParam = (page: Page): string | null => new URL(page.url()).searchParams.get("peek");

async function newRow(page: Page, title: string): Promise<void> {
  const peek = page.getByRole("complementary", { name: "Row peek" });
  await page.getByRole("button", { name: "New", exact: true }).click();
  await expect(peek.getByLabel("Row title")).toBeFocused({ timeout: 15_000 });
  await page.keyboard.type(title);
  await peek.getByRole("button", { name: "Close peek" }).click();
  await expect(page.locator(".t-row.t-body").filter({ hasText: title })).toHaveCount(1);
}

test.describe("row side peek: focus, width, stepping", () => {
  test.setTimeout(90_000);

  test("keeps focus, scroll, width and a title typed just before a reload", async ({ page, context }) => {
    await page.setViewportSize({ width: 1300, height: 420 });
    const user = await signIn(context, { email: uniqueEmail("peek2"), name: "Peek Two" });
    const collectionId = await seedDatabase(context, user);
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${collectionId}`);
    const peek = page.getByRole("complementary", { name: "Row peek" });
    // Toolbar "New" puts the row first: created in reverse, "First row" ends up on top.
    await newRow(page, "Second row");
    await newRow(page, "First row");

    const row = page.locator(".t-row.t-body").filter({ hasText: "First row" });
    await row.hover();
    await row.locator(".open-btn").click();
    await expect(peek.getByLabel("Row title")).toHaveValue("First row");
    await expect(peek).toBeFocused();
    expect((await peek.boundingBox())?.width).toBe(650);
    await page.mouse.move(1200, 200);
    await page.keyboard.press("Escape");
    await expect(peek).toHaveCount(0);
    await expect.poll(() => row.evaluate((el) => el.contains(document.activeElement))).toBe(true);

    await row.hover();
    await row.locator(".open-btn").click();
    const body = peek.locator('.bn-editor[contenteditable="true"]');
    await expect(body).toBeVisible({ timeout: 15_000 });
    await body.click();
    for (let i = 0; i < 12; i += 1) await page.keyboard.press("Enter");
    await peek.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    expect(await peek.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await expect(peek.getByRole("button", { name: "Close peek" })).toBeInViewport();

    const first = peekParam(page);
    await peek.getByRole("button", { name: "Next row" }).click();
    await expect(peek.getByLabel("Row title")).toHaveValue("Second row");
    expect(await peek.evaluate((el) => el.scrollTop)).toBe(0);
    await page.keyboard.press("ControlOrMeta+Shift+K");
    await expect.poll(() => peekParam(page)).toBe(first);
    await page.keyboard.press("ControlOrMeta+Shift+J");
    await expect.poll(() => peekParam(page)).not.toBe(first);

    await peek.getByLabel("Row title").fill("Renamed then reloaded");
    await page.reload();
    await expect(peek.getByLabel("Row title")).toHaveValue("Renamed then reloaded", { timeout: 20_000 });
    await expect(page.locator(".t-row.t-body").filter({ hasText: "Renamed then reloaded" })).toHaveCount(1);
  });
});
