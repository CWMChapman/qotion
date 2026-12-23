// Page covers on a phone: add from the title chrome, change in a sheet, remove from the tap menu.
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, openDrawer, pixel7 } from "../helpers/mobile.ts";
import { auditTapTargets } from "../helpers/tapTargets.ts";

const cover = (page: Page) => page.locator(".page.mode-full > .page-cover");
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const offenders = async (page: Page, within: RegExp) => (await auditTapTargets(page)).offenders.filter((line) => within.test(line));

for (const [device, profile] of Object.entries({ "Pixel 7": pixel7, "iPhone 14": iphone14 })) {
  test.describe(`CUJ-182 page cover on ${device}`, () => {
    test.use(profile);

    test("add, change in a sheet, and remove from the tap menu", async ({ page, context }) => {
      const user = await signIn(context, { email: uniqueEmail("cuj182"), name: "Phone Cover" });
      await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
      await openDrawer(page);
      await page.getByRole("button", { name: "New page", exact: true }).first().tap();
      await expect(page).toHaveURL(/\/p\/[^/]+$/);

      await page.getByRole("button", { name: "Add cover" }).tap();
      await expect(cover(page).locator("[data-cover]")).toBeVisible();
      const box = await cover(page).boundingBox();
      expect(box?.x).toBe(0);
      expect(box?.width).toBe(page.viewportSize()?.width);
      expect(box?.height).toBeGreaterThanOrEqual(120);
      expect(await overflow(page)).toBeLessThanOrEqual(0);

      await page.getByRole("button", { name: "Cover options" }).tap();
      await expect(page.getByRole("menuitem", { name: "Remove" })).toBeVisible();
      await expect.poll(() => offenders(page, /menu-item|Change cover|Remove/)).toEqual([]);
      await page.getByRole("menuitem", { name: "Change cover" }).tap();
      const sheet = page.getByRole("dialog").filter({ has: page.locator(".cover-picker") });
      await expect(sheet).toBeVisible();
      await expect.poll(() => offenders(page, /cover-picker/)).toEqual([]);
      await sheet.getByRole("button", { name: "Meadow" }).tap();
      await expect(cover(page).locator('[data-cover="meadow"]')).toBeVisible();
      await expect(sheet).toHaveCount(0);

      await page.getByRole("button", { name: "Cover options" }).tap();
      await page.getByRole("menuitem", { name: "Remove" }).tap();
      await expect(cover(page)).toHaveCount(0);
      await page.reload();
      await expect(page.getByRole("button", { name: "Add cover" })).toBeVisible();
      await expect(cover(page)).toHaveCount(0);
    });
  });
}
