import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";

test.use({ viewport: { width: 1300, height: 850 }, colorScheme: "light" });

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Sidebar" });
const html = (page: Page) => page.locator("html");

type Rgb = [number, number, number, number];

async function computed(target: Locator, prop: "color" | "backgroundColor" | "stroke"): Promise<Rgb> {
  const value = await target.evaluate((el, name) => getComputedStyle(el)[name], prop);
  const [r = 0, g = 0, b = 0, a = 1] = (value.match(/[\d.]+/g) ?? []).map(Number);
  return [r, g, b, a];
}

function luminance([r, g, b]: Rgb): number {
  const [x = 0, y = 0, z = 0] = [r, g, b].map((c) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * x + 0.7152 * y + 0.0722 * z;
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Dark text on a light fill (dark mono). */
async function expectDarkOnLight(target: Locator): Promise<void> {
  await expect.poll(async () => luminance(await computed(target, "backgroundColor"))).toBeGreaterThan(0.5);
  expect(luminance(await computed(target, "color"))).toBeLessThan(0.1);
}

async function toggleTheme(page: Page, to: "light" | "dark"): Promise<void> {
  await page.keyboard.press("ControlOrMeta+Shift+L");
  await expect(html(page)).toHaveAttribute("data-theme", to);
}

async function openNewPage(page: Page, title: string): Promise<string> {
  const before = page.url();
  await sidebar(page).getByRole("button", { name: "New page", exact: true }).click();
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const pageId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  const saved = page.waitForResponse(
    (res) => res.request().method() === "PATCH" && res.url().includes(`/pages/${pageId}`) && res.ok(),
  );
  await page.getByLabel("Page title").fill(title);
  await saved;
  await expect(sidebar(page).locator(`[data-page-id="${pageId}"]`)).toContainText(title.slice(0, 20));
  await page.getByLabel("Page title").blur();
  return pageId;
}

async function setup(page: Page): Promise<SignedIn> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj70"), name: "Token Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  return user;
}

interface Actor {
  context: BrowserContext;
  who: SignedIn;
}

async function post<T>({ context, who }: Actor, path: string, data: unknown): Promise<T> {
  const res = await context.request.post(path, {
    headers: {
      Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
      "X-TN-Account": String(who.accountIndex),
      "X-TN-User": who.userId,
      "X-TN-Mutation-Id": randomUUID(),
    },
    data,
  });
  if (!res.ok()) throw new Error(`POST ${path} failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

test.describe("CUJ-70 colour tokens and toasts", () => {
  test.slow();

  test("shows a readable trashed banner, a visible menu check and a matching theme-color", async ({ page }) => {
    await setup(page);
    await openNewPage(page, "Banner page");

    await page.getByRole("button", { name: "Page actions" }).click();
    const item = page.getByRole("menuitem", { name: "Default notifications" });
    const check = item.locator('svg:has(path[d^="m3 7.3"])');
    await expect(check).toBeVisible();
    expect(await computed(check, "stroke")).toEqual(await computed(item, "color"));
    expect(luminance(await computed(check, "stroke"))).toBeLessThan(0.2);
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();

    const banner = page.locator(".trashed-banner");
    const restore = banner.getByRole("button", { name: "Restore page" });
    await expect(restore).toBeVisible();
    for (const mode of ["light", "dark"] as const) {
      if (mode === "dark") await toggleTheme(page, mode);
      const background = await computed(banner, "backgroundColor");
      expect(background[3], mode).toBe(1);
      expect(contrast(await computed(restore, "color"), background), mode).toBeGreaterThanOrEqual(4.5);
    }
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "rgb(25, 25, 25)");

    await restore.click();
    await expect(banner).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByLabel("Page title")).toHaveText(/Banner page/);
    await toggleTheme(page, "light");
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "rgb(255, 255, 255)");
  });

  test("keeps a long-title toast inside the window, and holds it while hovered", async ({ page }) => {
    await page.clock.install();
    await setup(page);
    const pageId = await openNewPage(page, "Very long title ".repeat(13).slice(0, 200));

    const row = sidebar(page).locator(`[data-page-id="${pageId}"]`);
    await row.hover();
    await row.getByRole("button", { name: /^Actions for/ }).click();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();

    const toast = page.locator(".toast");
    await expect(toast).toBeVisible();
    const box = await toast.boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(1300);
    await expect(toast.getByRole("button", { name: "Undo" })).toBeInViewport({ ratio: 1 });
    await expect(toast.getByRole("button", { name: "Dismiss notification" })).toBeInViewport({ ratio: 1 });
    await toast.getByRole("button", { name: "Undo" }).click({ trial: true });
    await toast.getByRole("button", { name: "Dismiss notification" }).click({ trial: true });

    await toast.hover();
    await page.clock.fastForward(10_000);
    await expect(toast).toBeVisible();
    await page.mouse.move(5, 5);
    await page.clock.fastForward(10_000);
    await expect(toast).toHaveCount(0);
  });

  test("puts readable content on mono accent fills in light and dark", async ({ page, context, browser }) => {
    const owner = await signIn(context, { email: uniqueEmail("cuj70a"), name: "Accent Alice" });
    const actor: Actor = { context, who: owner };
    const { workspace } = await post<{ workspace: { id: string; slug: string } }>(actor, "/api/v1/workspaces", {
      name: "Accent fills",
    });
    const emailB = uniqueEmail("cuj70b");
    await seedMember(context.request, { workspaceSlug: workspace.slug, email: emailB, name: "Accent Bob", role: "member" });

    await page.goto(`/u/${owner.accountIndex}/w/${workspace.slug}`);
    await sidebar(page).getByRole("button", { name: "New page in General", exact: true }).click();
    await expect(page).toHaveURL(/\/p\/[^/]+$/);
    const pageId = new URL(page.url()).pathname.split("/").at(-1) ?? "";

    // Bob mentions Alice, so her inbox has a badge.
    const bobContext = await browser.newContext();
    try {
      const bob = await signIn(bobContext, { email: emailB, name: "Accent Bob" });
      const bobPage = await bobContext.newPage();
      await bobPage.goto(`/u/${bob.accountIndex}/w/${workspace.slug}/p/${pageId}`);
      await bobPage.locator(".topbar").getByRole("button", { name: "Comments", exact: true }).click();
      await bobPage.getByRole("textbox", { name: "Comment on this page" }).click();
      await bobPage.keyboard.type("Look @Accent");
      await bobPage.getByRole("option", { name: "Accent Alice", exact: true }).click();
      await bobPage.locator(".comments-composer__submit").click();
      await expect(bobPage.getByRole("complementary", { name: "Comments" })).toContainText("Look");
    } finally {
      await bobContext.close();
    }
    const detail = await context.request.get(`/api/v1/workspaces/${workspace.id}`, {
      headers: { "X-TN-Account": String(owner.accountIndex), "X-TN-User": owner.userId },
    });
    expect(detail.status(), await detail.text()).toBe(200);
    const teamId = ((await detail.json()) as { teams: { id: string; isDefault: boolean }[] }).teams.find((t) => t.isDefault)?.id;
    const root = `/api/v1/workspaces/${workspace.id}/collections`;
    const { collection } = await post<{ collection: { id: string } }>(actor, root, {
      parent: { type: "team", teamId },
      inline: false,
      title: "Accent DB",
    });
    await post(actor, `${root}/${collection.id}/properties`, { name: "Done", type: "checkbox" });
    await post(actor, `${root}/${collection.id}/rows`, { props: {} });

    // The badge comes from a queued job; reload until it has run.
    const badge = page.locator(".inbox-btn__badge");
    await expect(async () => {
      await page.reload();
      await expect(badge).toBeVisible({ timeout: 10_000 });
    }).toPass();
    await sidebar(page).getByText("Accent DB").click();
    const newButton = page.locator(".new-btn");
    await expect(newButton).toBeVisible();
    // A new row opens in the peek, which lists every property, the "Done" checkbox included.
    await page.locator(".new-btn .new-main").click();
    const checkbox = page.getByRole("complementary", { name: "Row peek" }).getByRole("checkbox", { name: "Done" });
    await expect(checkbox).toBeVisible();
    await checkbox.click();
    await expect(checkbox).toBeChecked();
    const tick = checkbox.locator("svg");

    const [r, g, b] = await computed(newButton, "backgroundColor");
    expect((Math.max(r, g, b) + Math.min(r, g, b)) / 2 / 255).toBeLessThanOrEqual(0.22);

    for (const mode of ["light", "dark"] as const) {
      if (mode === "dark") await toggleTheme(page, mode);
      await expect
        .poll(async () => contrast(await computed(tick, "stroke"), await computed(checkbox, "backgroundColor")), { message: mode })
        .toBeGreaterThanOrEqual(3);
    }

    await expectDarkOnLight(newButton);
    await expectDarkOnLight(badge);
    await page.goto(`/u/${owner.accountIndex}/w/${workspace.slug}/p/${pageId}`);
    await page.locator(".topbar").getByRole("button", { name: "Comments", exact: true }).click();
    const composer = page.getByRole("complementary", { name: "Comments" }).locator("textarea, [role=textbox]").last();
    await composer.click();
    await page.keyboard.type("Reply");
    await expectDarkOnLight(page.locator(".comments-composer__submit:enabled").last());
  });
});
