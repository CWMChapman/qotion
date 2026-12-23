import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

const SECTIONS = ["appearance", "connections", "api-tokens", "notifications", "account", "members", "teams", "workspace"];
const TOUCH_SECTIONS: ReadonlyArray<[string, string]> = [
  ["notifications", ".notif-settings__option"],
  ["workspace", ".workspace-settings__input"],
  ["api-tokens", ".api-tokens-tab__create"],
  ["account", "#my-account-name"],
  ["connections", ".connections-tab__hint"],
];

async function openSettings(page: Page, context: BrowserContext): Promise<string> {
  const user = await signIn(context, { email: uniqueEmail("cuj84"), name: "Settings Mobile" });
  const base = `/u/${user.accountIndex}/w/${user.slug}`;
  await page.goto(`${base}/settings`);
  return base;
}

const fitsWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

const scrollerFits = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll(".scroller")].every((el) => el.scrollWidth <= el.clientWidth));

/** Heights of the visible controls in the open section that are under 44px. */
const shortControls = (page: Page) =>
  page.locator(".settings__content").evaluate((root) =>
    [...root.querySelectorAll("button, select, input")]
      .map((el) => ({ name: el.className || el.tagName, height: Math.round(el.getBoundingClientRect().height) }))
      .filter((control) => control.height > 0 && control.height < 44),
  );

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-84 mobile settings, ${name}`, () => {
    test.use(device);

    test("a list of sections, then one section with a back row", async ({ page, context }) => {
      test.setTimeout(90_000);
      const base = await openSettings(page, context);

      const rows = page.locator(".settings__row");
      await expect(rows).toHaveCount(SECTIONS.length);
      for (const row of await rows.all()) expect(Math.round((await row.boundingBox())!.height)).toBeGreaterThanOrEqual(48);
      await expect(page.locator(".settings__tabs")).toHaveCount(0);

      await rows.filter({ hasText: "Notifications" }).tap();
      await expect(page).toHaveURL(`${base}/settings/notifications`);
      const back = page.locator(".settings__back");
      expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await back.tap();
      await expect(page).toHaveURL(`${base}/settings`);

      for (const section of SECTIONS) {
        await page.goto(`${base}/settings/${section}`);
        await expect(page.locator(".settings__content > *").first()).toBeVisible();
        await expect(page.getByText(/^Loading/)).toHaveCount(0);
        expect(await fitsWidth(page), section).toBe(true);
        expect(await scrollerFits(page), section).toBe(true);
      }

      await page.goto(`${base}/settings/appearance`);
      await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toHaveCount(0);
      expect((await page.locator(".settings__content").boundingBox())!.y).toBeLessThanOrEqual(140);
    });

    test("controls are at least 44px tall", async ({ page, context }) => {
      test.setTimeout(90_000);
      const base = await openSettings(page, context);

      for (const [section, ready] of TOUCH_SECTIONS) {
        await page.goto(`${base}/settings/${section}`);
        await expect(page.locator(ready).first()).toBeVisible();
        expect(await shortControls(page), section).toEqual([]);
      }

      // Save only shows once the form is dirty.
      await page.goto(`${base}/settings/account`);
      await page.locator("#my-account-name").fill("Renamed person");
      await expect(page.locator(".my-account__save")).toBeVisible();
      expect(await shortControls(page), "account, dirty").toEqual([]);

      await page.goto(`${base}/settings/workspace`);
      await page.locator(".workspace-settings__input").fill("Renamed workspace");
      await expect(page.locator(".workspace-settings__save")).toBeVisible();
      expect(await shortControls(page), "workspace, dirty").toEqual([]);

      await page.goto(`${base}/settings/notifications`);
      const mute = page.getByRole("switch", { name: "Mute this workspace" });
      await mute.tap();
      await expect(mute).toBeChecked();
    });
  });
}

test.describe("CUJ-84 settings, desktop", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("/settings opens the modal with Appearance active", async ({ page, context }) => {
    const base = await openSettings(page, context);
    await expect(page).toHaveURL(`${base}/settings/appearance`);
    await expect(page.locator(".settings__tab--active")).toHaveText("Appearance");
    await expect(page.getByRole("dialog").getByRole("heading", { level: 1 })).toHaveText("Appearance");
    await expect(page.locator(".settings__back, .settings__row")).toHaveCount(0);
  });
});
