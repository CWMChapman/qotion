import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const topCrumbs = (page: Page) => page.locator(".topbar .crumbs");

async function expectFreshPage(page: Page, before: string): Promise<void> {
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(page.getByLabel("Page title")).toHaveValue("");
  await expect(page.getByLabel("Page title")).toBeFocused();
}

// Types without clicking or waiting, so focus stolen after the page opens loses the input.
async function typeTitle(page: Page, title: string): Promise<void> {
  await page.keyboard.type(title);
  await expect(page.getByLabel("Page title")).toHaveValue(title);
  await expect(page.locator(".sidebar").getByText(title, { exact: true }).first()).toBeVisible();
}

test.describe("CUJ-24 page header, top bar and breadcrumbs", () => {
  test("new page takes the title caret, Enter goes to the body, one breadcrumb, top-bar actions", async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1300, height: 800 });
    const user = await signIn(context, { email: uniqueEmail("header"), name: "Header Tester" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);

    // Every way of making a page leaves the caret in the title.
    let before = page.url();
    await page.getByRole("button", { name: "New page", exact: true }).click();
    await expectFreshPage(page, before);
    await expect(page.getByLabel("Page title")).toHaveAttribute("placeholder", "New page");
    await typeTitle(page, "Hello");

    before = page.url();
    await page.getByRole("button", { name: "New page in Private" }).click();
    await expectFreshPage(page, before);
    await typeTitle(page, "Hello2");
    before = page.url();
    await page.keyboard.press("ControlOrMeta+Shift+N");
    await expectFreshPage(page, before);
    await typeTitle(page, "Hello3");

    await expect(page.locator("nav.page-crumbs")).toHaveCount(0);
    await expect(topCrumbs(page).locator(".crumb").first()).toHaveText("Private");

    // Enter moves into the body once the editor is up.
    const editor = page.locator('.page-body .bn-editor[contenteditable="true"]');
    await expect(editor).toBeVisible({ timeout: 15_000 });
    await page.getByLabel("Page title").click();
    await page.keyboard.press("ControlOrMeta+A");
    // Let the title save land: an icon write racing it makes the title PATCH stale.
    const titleSaved = page.waitForResponse(
      (res) => res.request().method() === "PATCH" && (res.request().postData() ?? "").includes("Tab test") && res.ok(),
    );
    await page.keyboard.type("Tab test");
    await page.keyboard.press("Enter");
    await page.keyboard.type("body");
    await expect(page.getByLabel("Page title")).toHaveValue("Tab test");
    await expect(editor.locator(".bn-block-content").first()).toContainText("body");
    await expect.poll(() => page.title()).toBe("Tab test");
    await expect(topCrumbs(page).locator(".crumb").last()).toHaveText("Tab test");

    await titleSaved;

    // Icon search.
    await page.getByLabel("Page title").hover();
    await page.getByRole("button", { name: "Add icon" }).click();
    await page.getByRole("searchbox", { name: "Search emoji" }).fill("rocket");
    await page.getByRole("dialog", { name: "Choose page icon" }).locator(".emoji-picker__btn").first().click();
    await expect(page.getByRole("button", { name: "Change page icon" })).toHaveText("🚀");
    await expect.poll(() => page.title()).toBe("🚀 Tab test");

    // Actions stay in the top bar while a long page scrolls.
    await editor.locator(".bn-block-content").first().click();
    for (let i = 0; i < 40; i += 1) await page.keyboard.press("Enter");
    await page.locator(".scroller").evaluate((el) => el.scrollBy(0, 2000));
    const bar = page.locator(".topbar");
    await expect(bar.getByRole("button", { name: "Page actions" })).toBeInViewport();
    await expect(bar.getByRole("button", { name: "Comments", exact: true })).toBeInViewport();
    await expect(bar.getByText(/^Edited /)).toBeVisible();

    const favorites = page.locator("[data-favorite-id]").filter({ hasText: "Tab test" });
    await bar.getByRole("button", { name: "Favorite", exact: true }).click();
    await expect(favorites).toBeVisible();
    await expect(bar.getByRole("button", { name: "Favorite", exact: true })).toHaveAttribute("aria-pressed", "true");

    // Full width leaves the bar edge to edge (crumbs 12px from the sidebar, actions 12px from the right);
    // long titles are clipped.
    await page.locator(".scroller").evaluate((el) => el.scrollTo(0, 0));
    await bar.getByRole("button", { name: "Page actions" }).click();
    await page.getByRole("menuitem", { name: "Appearance" }).click();
    await page.getByRole("switch", { name: "Full width" }).click();
    const edges = () =>
      bar.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const crumbs = el.querySelector(".crumbs")!.getBoundingClientRect();
        const actions = el.querySelector(".topbar__actions")!.getBoundingClientRect();
        return [crumbs.left - box.left, box.right - actions.right];
      });
    await expect.poll(async () => Math.max(...(await edges()).map((gap) => Math.abs(gap - 12)))).toBeLessThanOrEqual(2);

    await page.getByLabel("Page title").fill("long title ".repeat(11));
    const current = topCrumbs(page).locator(".crumb.current .crumb__label");
    await expect.poll(() => current.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    await expect(current).toHaveCSS("text-overflow", "ellipsis");
  });

  test("a row of a nested database shows its parent page in the breadcrumb", async ({ page, context }) => {
    const user = await signIn(context, { email: uniqueEmail("crumbs"), name: "Crumb Tester" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
    await page.getByRole("button", { name: "New page", exact: true }).click();
    await expect(page.getByLabel("Page title")).toBeFocused();
    await page.keyboard.type("Parent P");
    const editor = page.locator('.page-body .bn-editor[contenteditable="true"]');
    await expect(editor).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".sidebar").getByText("Parent P").first()).toBeVisible();
    await page.keyboard.press("Enter");
    await page.keyboard.type("/database");
    const created = page.waitForResponse(
      (res) => res.request().method() === "POST" && res.url().includes("/collections") && res.ok(),
    );
    await page.getByRole("option", { name: /Full-page database/i }).first().click();
    await created;
    await expect(page.locator(".db-title")).toBeVisible();
    await expect(topCrumbs(page)).toContainText("Parent P");

    await page.getByRole("button", { name: "New", exact: true }).first().click();
    const row = page.locator(".t-row.t-body").first();
    await expect(row).toBeVisible();
    await row.hover();
    await row.locator(".open-btn").click();
    await page.getByRole("button", { name: "Open in full page" }).click();
    await expect(topCrumbs(page)).toHaveText(/Private\/.*Parent P\/.*Untitled\/.*Untitled/);
  });
});
