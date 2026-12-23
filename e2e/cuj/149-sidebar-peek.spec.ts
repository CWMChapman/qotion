import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

async function openCollapsed(page: Page, context: BrowserContext): Promise<void> {
  await page.setViewportSize({ width: 1300, height: 700 });
  const user = await signIn(context, { email: uniqueEmail("cuj149"), name: "Peek Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.locator(".sidebar").hover();
  await page.getByRole("button", { name: "Close sidebar" }).click();
  await expect(page.locator(".sidebar")).toBeHidden();
}

const mainX = async (page: Page): Promise<number | undefined> => (await page.locator("main.main").boundingBox())?.x;

test.describe("CUJ-149 peek the collapsed sidebar", () => {
  test("hovering the left edge floats it, leaving hides it, » pins it", async ({ page, context }) => {
    await openCollapsed(page, context);
    const sidebar = page.locator(".sidebar");
    await expect.poll(() => mainX(page)).toBe(0);

    await page.mouse.move(4, 300);
    await expect(sidebar).toBeVisible();
    await expect.poll(async () => (await sidebar.boundingBox())?.x).toBe(0);
    expect(await sidebar.boundingBox()).toEqual({ x: 0, y: 45, width: 240, height: 700 - 90 });
    expect(await mainX(page)).toBe(0);

    // Navigating from it keeps it floating.
    await page.getByRole("button", { name: "New page in Private", exact: true }).click();
    await expect(page).toHaveURL(/\/p\/[^/]+$/);
    await expect(sidebar).toBeVisible();
    expect(await mainX(page)).toBe(0);

    await page.mouse.move(800, 300);
    await expect(sidebar).toBeHidden();

    await page.getByRole("button", { name: "Open sidebar" }).hover();
    await expect(sidebar).toBeVisible();
    await page.getByRole("button", { name: "Open sidebar" }).click();
    await expect(page.locator(".app")).toHaveClass(/sb-open/);
    await page.mouse.move(800, 300);
    await expect.poll(() => mainX(page)).toBe(240);
    await expect(sidebar).toBeVisible();
  });

  test("an open popover holds it; once closed it hides and focus returns to »", async ({ page, context }) => {
    await openCollapsed(page, context);
    const sidebar = page.locator(".sidebar");
    await page.mouse.move(4, 300);
    await expect(sidebar).toBeVisible();
    await page.getByRole("button", { name: "New team", exact: true }).click();
    await expect(page.locator(".popover")).toBeVisible();

    await page.mouse.move(800, 300);
    // Outlast the close delay: the open popover must keep the sidebar.
    await page.waitForTimeout(600);
    await expect(sidebar).toBeVisible();

    // The pointer stays still, so only the postponed close can hide it.
    await page.keyboard.press("Escape");
    await expect(sidebar).toBeHidden();
    await expect(page.getByRole("button", { name: "Open sidebar" })).toBeFocused();
  });
});
