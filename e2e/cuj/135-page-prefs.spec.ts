import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Sidebar" });
const row = (page: Page, pageId: string) => sidebar(page).locator(`[data-page-id="${pageId}"]`);
const pageRoot = (page: Page) => page.locator(".page.mode-full");

async function createPage(page: Page, name: string): Promise<string> {
  const before = page.url();
  await sidebar(page).getByRole("button", { name: "New page", exact: true }).click();
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const pageId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  const saved = page.waitForResponse(
    (res) => res.request().method() === "PATCH" && res.url().includes(`/pages/${pageId}`) && res.ok(),
  );
  await page.getByLabel("Page title").fill(name);
  await saved;
  await expect(row(page, pageId)).toContainText(name);
  await page.getByLabel("Page title").blur();
  return pageId;
}

const BOTH_ON = /page--full-width page--small-text/;
const toggle = (page: Page, name: string) => page.getByRole("switch", { name });

/** The switches sit in the "..." menu's Appearance submenu. */
async function openMenu(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Page actions" }).click();
  await page.getByRole("menuitem", { name: "Appearance" }).click();
}

async function turnBothOn(page: Page): Promise<void> {
  await openMenu(page);
  await toggle(page, "Full width").click();
  await toggle(page, "Small text").click();
  await expect(pageRoot(page)).toHaveClass(BOTH_ON);
  await page.keyboard.press("Escape");
}

/** A page in the General teamspace of a new shared workspace, open in `page`. */
async function sharedPage(context: BrowserContext, page: Page): Promise<{ slug: string; pageId: string }> {
  const who = await signIn(context, { email: uniqueEmail("cuj135-owner"), name: "Prefs Owner" });
  const res = await context.request.post("/api/v1/workspaces", {
    headers: {
      Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
      "X-TN-Account": String(who.accountIndex),
      "X-TN-User": who.userId,
      "X-TN-Mutation-Id": randomUUID(),
    },
    data: { name: "Layout" },
  });
  const { slug } = ((await res.json()) as { workspace: { slug: string } }).workspace;
  await page.goto(`/u/${who.accountIndex}/w/${slug}`);
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  await expect(page.getByLabel("Page title")).toBeFocused();
  return { slug, pageId: new URL(page.url()).pathname.split("/").at(-1) ?? "" };
}

/** Opens the "..." menu, checks both switches and the page layout, then closes it. */
async function expectPrefs(page: Page, title: string, on: boolean): Promise<void> {
  await expect(page.getByLabel("Page title")).toHaveValue(title);
  await expect(pageRoot(page)).toHaveClass(on ? BOTH_ON : /^page mode-full$/);
  await openMenu(page);
  for (const name of ["Full width", "Small text"]) {
    await expect(page.getByRole("switch", { name })).toHaveAttribute("aria-checked", String(on));
  }
  await page.keyboard.press("Escape");
  await expect(page.getByRole("switch", { name: "Full width" })).toHaveCount(0);
}

test.describe("CUJ-135 page layout settings", () => {
  test("Full width and Small text belong to the page they are set on", async ({ page }) => {
    const user = await signIn(page.context(), { email: uniqueEmail("cuj135"), name: "Prefs Tester" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
    const first = await createPage(page, "Alpha");
    const second = await createPage(page, "Beta");

    await row(page, first).getByRole("link").click();
    await expect(page.getByLabel("Page title")).toHaveValue("Alpha");
    await openMenu(page);
    await page.getByRole("switch", { name: "Full width" }).click();
    await page.getByRole("switch", { name: "Small text" }).click();
    await page.keyboard.press("Escape");
    await expectPrefs(page, "Alpha", true);

    await row(page, second).getByRole("link").click();
    await expectPrefs(page, "Beta", false);
    await row(page, first).getByRole("link").click();
    await expectPrefs(page, "Alpha", true);

    await page.reload();
    await expectPrefs(page, "Alpha", true);
    await row(page, second).getByRole("link").click();
    await expectPrefs(page, "Beta", false);
  });

  test("another member sees the settings live", async ({ page, context, browser }) => {
    const { slug, pageId } = await sharedPage(context, page);
    const other = await browser.newContext();
    try {
      const email = uniqueEmail("cuj135-member");
      await seedMember(context.request, { workspaceSlug: slug, email, name: "Second Member", role: "member" });
      const member = await signIn(other, { email, name: "Second Member" });
      const pageB = await other.newPage();
      await pageB.goto(`/u/${member.accountIndex}/w/${slug}/p/${pageId}`);
      await expect(pageB.locator(".ProseMirror")).toHaveAttribute("contenteditable", "true", { timeout: 20_000 });
      await expect(pageRoot(pageB)).toHaveClass(/^page mode-full$/);
      await turnBothOn(page);
      await expect(pageRoot(pageB)).toHaveClass(BOTH_ON);
      await expect(pageB.locator(".page-body .bn-inline-content").first()).toHaveCSS("font-size", "14px");
    } finally {
      await other.close();
    }
  });

  // v1 has no read-only role, so the server's answer is rewritten to one.
  test("a viewer sees the switches but cannot change them", async ({ page }) => {
    const user = await signIn(page.context(), { email: uniqueEmail("cuj135-viewer"), name: "Prefs Viewer" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
    const pageId = await createPage(page, "Read only");
    await page.route(`**/api/v1/workspaces/*/pages/${pageId}`, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...((await response.json()) as object), canEdit: false } });
    });
    await page.reload();
    await expect(page.getByLabel("Page title")).not.toBeEditable();
    await openMenu(page);
    await expect(toggle(page, "Full width")).toBeDisabled();
    await expect(toggle(page, "Small text")).toBeDisabled();
  });

  test("a setting kept in this browser moves to the page once", async ({ page }) => {
    const user = await signIn(page.context(), { email: uniqueEmail("cuj135-legacy"), name: "Prefs Mover" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
    const pageId = await createPage(page, "Old setting");
    const key = `tn:v2:page-prefs:${user.userId}`;
    const patches: unknown[] = [];
    page.on("request", (request) => {
      if (request.method() === "PATCH" && request.url().endsWith(`/pages/${pageId}`)) patches.push(request.postDataJSON());
    });
    await page.evaluate(
      ([name, id]) => localStorage.setItem(name, JSON.stringify({ v: 2, pages: { [id]: { fullWidth: true, smallText: true } } })),
      [key, pageId] as const,
    );
    await page.reload();
    await expect(pageRoot(page)).toHaveClass(BOTH_ON);
    await expect.poll(() => page.evaluate((name) => localStorage.getItem(name), key)).toBeNull();
    await page.reload();
    await expectPrefs(page, "Old setting", true);
    expect(patches).toEqual([{ fullWidth: true, smallText: true }]);
  });

  test("offline, the switches wait for a connection", async ({ page, context }) => {
    const user = await signIn(context, { email: uniqueEmail("cuj135-offline"), name: "Prefs Offline" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
    await createPage(page, "Offline");
    await context.setOffline(true);
    await openMenu(page);
    await expect(toggle(page, "Full width")).toBeDisabled();
    await expect(toggle(page, "Full width")).toHaveAttribute("title", "Needs a connection");
    await context.setOffline(false);
    await expect(toggle(page, "Full width")).toBeEnabled();
  });
});
