// CUJ-137 Cmd+K: fixed size, marked title matches, fresh after reconnect, early Enter.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

const palette = (page: Page) => page.getByRole("dialog", { name: "Search" });
const input = (page: Page) => palette(page).getByRole("combobox", { name: "Search" });

/** Signs in and creates one page called `title`; returns its path. */
async function seed(page: Page, title: string): Promise<string> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj137"), name: "Palette Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("navigation", { name: "Sidebar" }).getByRole("button", { name: "New page", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const path = new URL(page.url()).pathname;
  const saved = page.waitForResponse((res) => res.request().method() === "PATCH" && res.ok());
  await page.getByLabel("Page title").fill(title);
  await saved;
  await page.getByLabel("Page title").blur();
  await page.getByRole("link", { name: "Home" }).click();
  await expect(page).not.toHaveURL(/\/p\//);
  return path;
}

const bottom = async (page: Page) => {
  const box = await palette(page).boundingBox();
  return (box?.y ?? 0) + (box?.height ?? 0);
};

test("CUJ-137: the palette keeps its size and marks the title match", async ({ page }) => {
  await seed(page, "Zephyr plan");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page).getByRole("option", { name: /Zephyr plan/ })).toBeVisible();
  const recent = await bottom(page);

  await input(page).fill("zephyr");
  const mark = palette(page).getByRole("option", { name: /Zephyr plan/ }).locator("mark");
  await expect(mark).toHaveText("Zephyr");
  await expect(mark).toHaveCSS("font-weight", "600");
  expect(Math.abs((await bottom(page)) - recent)).toBeLessThanOrEqual(1);

  await input(page).fill("qqqxv");
  await expect(palette(page).getByText('No results for "qqqxv"')).toBeVisible();
  await expect(palette(page).getByText("Best matches")).toBeHidden();
  expect(Math.abs((await bottom(page)) - recent)).toBeLessThanOrEqual(1);
});

test("CUJ-137: offline results are replaced once the connection returns", async ({ page, context }) => {
  await seed(page, "Zephyr plan");
  await page.keyboard.press("ControlOrMeta+k");
  await context.setOffline(true);
  await input(page).fill("zephyr");
  const note = palette(page).getByText("Offline — showing pages opened on this device");
  await expect(note).toBeVisible();
  await context.setOffline(false);
  await expect(note).toBeHidden({ timeout: 2000 });
});

test("CUJ-137: Enter before the results arrive opens the top hit once", async ({ page }) => {
  const path = await seed(page, "Zephyr plan");
  await page.route("**/search?*", async (route) => {
    await new Promise((r) => setTimeout(r, 500));
    await route.continue();
  });
  await page.keyboard.press("ControlOrMeta+k");
  const before = await page.evaluate(() => history.length);
  await input(page).fill("zephyr");
  await input(page).press("Enter");
  await expect(page).toHaveURL((url) => url.pathname === path);
  await expect(palette(page)).toBeHidden();
  expect(await page.evaluate(() => history.length)).toBe(before + 1);
});
