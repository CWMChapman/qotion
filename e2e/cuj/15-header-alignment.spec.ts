import { expect, test } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

async function leftEdge(locator: Locator): Promise<number> {
  return locator.evaluate((el) => el.getBoundingClientRect().left);
}

test.describe("CUJ-15 page header alignment", () => {
  test("breadcrumb, title, and body share one left edge on normal and database pages at 1300x900", async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1300, height: 900 });
    const { accountIndex, slug } = await signIn(context, {
      email: uniqueEmail("align"),
      name: "Align Tester",
    });

    await page.goto(`/u/${accountIndex}/w/${slug}`);
    const topCrumbs = page.locator(".topbar .crumbs");
    const homeGreeting = page.locator(".home-greeting");
    await expect(topCrumbs).toBeVisible();
    await expect(homeGreeting).toBeVisible();
    // The bar runs edge to edge on every page type, 12px in from the sidebar and the right edge.
    const expectEdgeToEdge = async (): Promise<void> => {
      const bar = await page.locator(".topbar").boundingBox();
      const crumbs = await topCrumbs.boundingBox();
      const actions = await page.locator(".topbar__actions").boundingBox();
      if (!bar || !crumbs) throw new Error("top bar not measurable");
      expect(Math.abs(crumbs.x - bar.x - 12)).toBeLessThanOrEqual(2);
      if (actions && actions.width > 0) {
        expect(Math.abs(bar.x + bar.width - (actions.x + actions.width) - 12)).toBeLessThanOrEqual(2);
      }
    };
    await expectEdgeToEdge();

    // 1. Normal page: page-title and editor block content align.
    await page.getByRole("button", { name: "New page", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/u/${accountIndex}/w/${slug}/p/.+`));

    const pageId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
    const titleSaved = page.waitForResponse(
      (res) => res.request().method() === "PATCH" && res.url().includes(`/pages/${pageId}`) && res.ok(),
    );
    await page.getByLabel("Page title").fill("Alignment Check");
    await titleSaved;

    const editor = page.locator('.bn-editor[contenteditable="true"]');
    await expect(editor).toBeVisible({ timeout: 15_000 });
    await editor.click();
    await page.keyboard.type("Body paragraph");

    await expect(page.locator(".page-crumbs")).toHaveCount(0);
    const pageTitleLeft = await leftEdge(page.getByLabel("Page title"));
    const bodyLeft = await leftEdge(page.locator(".page-body .bn-block-content").first());

    await expectEdgeToEdge();
    expect(Math.abs(bodyLeft - pageTitleLeft)).toBeLessThanOrEqual(2);

    // 2. Database page: database title, toolbar, and table share one left edge.
    await page.keyboard.press("Enter");
    await page.keyboard.type("/database");
    const dbOption = page.getByRole("option", { name: /Full-page database/i }).first();
    await expect(dbOption).toBeVisible();
    const dbCreated = page.waitForResponse(
      (res) => res.request().method() === "POST" && res.url().includes("/collections") && res.ok(),
    );
    await dbOption.click();
    await dbCreated;

    const dbTitle = page.locator(".db-title");
    const viewTabs = page.locator(".view-bar .view-tabs");
    const table = page.locator(".table");
    await expect(dbTitle).toBeVisible();
    await expect(viewTabs).toBeVisible();
    await expect(table).toBeVisible();

    const dbTitleLeft = await leftEdge(dbTitle);
    const viewTabsLeft = await leftEdge(viewTabs);
    const tableLeft = await leftEdge(table);

    await expectEdgeToEdge();
    expect(Math.abs(viewTabsLeft - dbTitleLeft)).toBeLessThanOrEqual(2);
    expect(Math.abs(tableLeft - dbTitleLeft)).toBeLessThanOrEqual(2);
  });
});
