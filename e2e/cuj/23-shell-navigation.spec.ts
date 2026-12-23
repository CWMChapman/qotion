import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

function baseOrigin(): string {
  return new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
}

async function openHome(page: Page, context: BrowserContext, tag: string): Promise<SignedIn> {
  await page.setViewportSize({ width: 1300, height: 850 });
  const user = await signIn(context, { email: uniqueEmail(tag), name: "Shell Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await expect(page.locator(".sidebar")).toBeVisible();
  return user;
}

/** Runs the test-only fixture import and returns the Event Planner database page id. */
async function importCalendar(page: Page, who: SignedIn): Promise<string> {
  const res = await page.request.post("/api/test/import", {
    headers: { Origin: baseOrigin(), "X-TN-Account": String(who.accountIndex), "X-TN-User": who.userId },
    data: { workspaceSlug: who.slug },
  });
  expect(res.status()).toBe(200);
  const { collectionPageId } = (await res.json()) as { collectionPageId: string };
  return collectionPageId;
}

async function expectSameSidebar(page: Page): Promise<void> {
  await expect(page.locator('.sidebar[data-probe="1"]')).toBeVisible();
}

test.describe("CUJ-23 shell navigation", () => {
  test("keeps the sidebar and table mounted across page, view, peek and settings navigation", async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const user = await openHome(page, context, "cuj23-nav");
    const base = `/u/${user.accountIndex}/w/${user.slug}`;
    const calendarId = await importCalendar(page, user);
    await page.reload();
    await expect(page.locator(".sidebar")).toBeVisible();

    await page.locator(".sidebar").evaluate((el) => (el.dataset["probe"] = "1"));
    await page.locator(".sidebar").getByRole("link", { name: "Event Planner" }).first().click();
    await expect(page).toHaveURL(new RegExp(`/p/${calendarId}$`));
    await expect(page.getByRole("tab").first()).toBeVisible();
    await expectSameSidebar(page);

    await page.getByRole("tab", { name: "Pipeline", exact: true }).click();
    await expect(page).toHaveURL(/\?v=/);
    await expectSameSidebar(page);
    await page.getByRole("tab", { name: "Default view", exact: true }).click();
    await expect(page.locator(".view-table")).toBeVisible();

    const scroller = page.locator(".scroller");
    await expect.poll(() => scroller.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(700);
    await scroller.evaluate((el) => (el.scrollTop = 600));
    // A row that is already fully in view, so neither the hover nor the click scrolls.
    const rows = page.locator(".view-table .t-row");
    const visible = await rows.evaluateAll((els) =>
      els.findIndex((el) => {
        const { top, bottom } = el.getBoundingClientRect();
        return top > 250 && bottom < window.innerHeight - 50;
      }),
    );
    expect(visible).toBeGreaterThanOrEqual(0);
    await rows.nth(visible).locator(".t-title").hover();
    await rows.nth(visible).locator(".open-btn").click();
    await expect(page.getByRole("complementary", { name: "Row peek" })).toBeVisible();
    await expect(page.getByText(/Loading/)).toHaveCount(0);
    expect(await scroller.evaluate((el) => el.scrollTop)).toBeGreaterThanOrEqual(590);
    await expectSameSidebar(page);

    await page.getByRole("button", { name: "Close peek" }).click();
    await page.locator(".sidebar").getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(`${base}/settings/appearance`);
    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Members" }).click();
    await expect(page).toHaveURL(`${base}/settings/members`);
    await expectSameSidebar(page);
  });

  test("unknown URLs show Page not found and bare settings opens Appearance", async ({ page, context }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const user = await openHome(page, context, "cuj23-404");
    const base = `/u/${user.accountIndex}/w/${user.slug}`;

    await page.goto(`${base}/nonsense`);
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(page.locator(".sidebar")).toBeVisible();

    await page.goto(`${base}/settings`);
    await expect(page).toHaveURL(`${base}/settings/appearance`);
    await expect(page.getByRole("heading", { name: "Appearance", level: 1 })).toBeVisible();

    await page.goto("/totally/bogus");
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(page.locator(".sidebar")).toHaveCount(0);
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("a notification deep link runs outside the shell instead of Page not found", async ({ page, context }) => {
    const user = await openHome(page, context, "cuj23-deeplink");

    // Without `?u=` DeepLinkView sends the visitor to "/", which proves the route rendered.
    await page.goto("/n/not-a-notification");
    await expect(page).toHaveURL(new RegExp(`/u/${user.accountIndex}/w/${user.slug}`));
    await expect(page.getByRole("heading", { name: "Page not found" })).toHaveCount(0);
  });

  test("global shortcuts: sidebar state persists, search keys, theme, and Cmd+K on a selection", async ({
    page,
    context,
  }) => {
    await openHome(page, context, "cuj23-keys");
    const dialog = page.getByRole("dialog", { name: "Search" });

    await page.keyboard.press("ControlOrMeta+k");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await expect(dialog).toBeHidden();
    await page.keyboard.press("ControlOrMeta+p");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");

    const theme = await page.locator("html").getAttribute("data-theme");
    await page.keyboard.press("ControlOrMeta+Shift+L");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme === "dark" ? "light" : "dark");

    await page.getByRole("button", { name: "New page in Private", exact: true }).click();
    await expect(page).toHaveURL(/\/p\/[^/]+$/);
    await page.locator('.page-body [contenteditable="true"]').first().click();
    await page.keyboard.type("linkme");
    await page.keyboard.press("Shift+Home");
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("linkme");
    await page.keyboard.press("ControlOrMeta+k");
    await expect(dialog).toBeHidden();

    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+\\");
    await expect(page.locator(".sidebar")).toBeHidden();
    await page.reload();
    await expect(page.getByLabel("Page title")).toBeVisible();
    await expect(page.locator(".sidebar")).toBeHidden();
    await expect(page.getByRole("button", { name: /open sidebar/i })).toBeVisible();
  });
});
