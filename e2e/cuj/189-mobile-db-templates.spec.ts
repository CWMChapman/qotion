// Database templates on a phone: the caret opens a sheet, "•••" a nested one, 44px targets.
import { randomUUID } from "node:crypto";
import { type BrowserContext, type Locator, type Page, expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { pixel7 } from "../helpers/mobile.ts";

async function seed(context: BrowserContext): Promise<string> {
  const user = await signIn(context, { email: uniqueEmail("cuj189"), name: "Phone Templates" });
  const headers = () => ({
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  });
  const base = `/api/v1/workspaces/${user.workspaceId}`;
  const post = async <T>(path: string, data: object): Promise<T> => {
    const res = await context.request.post(`${base}/${path}`, { headers: headers(), data });
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()) as T;
  };
  const tree = (await (await context.request.get(`${base}/pages/tree`, { headers: headers() })).json()) as { teams: Array<{ id: string }> };
  const made = await post<{ collection: { id: string } }>("collections", { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Tracker" });
  await post(`collections/${made.collection.id}/templates`, { title: "Bug report with a rather long template name" });
  return `/u/${user.accountIndex}/w/${user.slug}/p/${made.collection.id}`;
}

async function expectTall(target: Locator): Promise<void> {
  await expect.poll(async () => (await target.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
}

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test.describe("CUJ-189 database templates on a phone", () => {
  test.use(pixel7);
  test.setTimeout(90_000);

  test("the caret opens a sheet; a template makes a row; •••  opens a nested sheet", async ({ page, context }) => {
    await page.goto(await seed(context));
    const tools = page.locator(".view-tools");
    const caret = tools.getByRole("button", { name: "New page options" });
    await expect(caret).toBeVisible({ timeout: 20_000 });
    await expectTall(caret);
    await caret.tap();

    const sheet = page.getByRole("dialog");
    const menu = sheet.locator(".tpl-menu");
    await expect(menu).toContainText("Templates for Tracker");
    const bug = menu.locator(".tpl-row__pick").filter({ hasText: "Bug report" });
    const more = menu.getByRole("menuitem", { name: /^Options for Bug/ });
    for (const target of [menu.getByRole("button", { name: /^Reorder Bug/ }), bug, more, menu.locator(".tpl-row__pick").filter({ hasText: "Empty" }), menu.getByRole("menuitem", { name: "New template" })]) await expectTall(target);
    expect(await noOverflow(page)).toBe(true);
    const box = await more.boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);

    // The row menu and its submenu push panels into the same sheet.
    await more.tap();
    const setDefault = sheet.getByRole("menuitem", { name: "Set as default" });
    await expect(setDefault).toBeVisible();
    await expectTall(sheet.getByRole("menuitem", { name: "Duplicate" }));
    await setDefault.tap();
    await sheet.getByRole("menuitem", { name: "For all views" }).tap();
    await expect(bug).toContainText("Default");

    const created = page.waitForResponse((r) => r.request().method() === "POST" && /\/rows$/.test(new URL(r.url()).pathname) && r.ok());
    await bug.tap();
    await created;
    await expect(page.getByRole("dialog", { name: "Row peek" })).toContainText("Bug report");
    expect(await noOverflow(page)).toBe(true);
  });
});
