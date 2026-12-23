// Page layout settings on a phone: no switches, but a page's small text still renders (title only).
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, openDrawer, pixel7 } from "../helpers/mobile.ts";

const title = (page: Page) => page.getByLabel("Page title");
const fontSize = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

for (const [device, profile] of Object.entries({ "Pixel 7": pixel7, "iPhone 14": iphone14 })) {
  test.describe(`CUJ-180 page layout settings on ${device}`, () => {
    test.use(profile);

    test("no switches in the sheet; small text set elsewhere shrinks the title, not the body", async ({ page, context }) => {
      const user = await signIn(context, { email: uniqueEmail("cuj180"), name: "Phone Tester" });
      await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
      await openDrawer(page);
      await page.getByRole("button", { name: "New page", exact: true }).first().tap();
      await expect(page).toHaveURL(/\/p\/[^/]+$/);
      const pageId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
      const body = ".page-body .bn-inline-content";
      await expect(page.locator(".page-body .bn-editor")).toHaveAttribute("contenteditable", "true", { timeout: 20_000 });
      const before = { title: await fontSize(page, ".page-title"), body: await fontSize(page, body) };

      await page.getByRole("button", { name: "Page actions" }).tap();
      await expect(page.getByRole("menuitem", { name: /^Copy link/ })).toBeVisible();
      await expect(page.getByRole("switch", { name: /Full width|Small text/ })).toHaveCount(0);
      await page.keyboard.press("Escape");

      // What the desktop switches send.
      const res = await context.request.patch(`/api/v1/workspaces/${user.workspaceId}/pages/${pageId}`, {
        headers: {
          Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
          "X-TN-Account": String(user.accountIndex),
          "X-TN-User": user.userId,
          "X-TN-Mutation-Id": randomUUID(),
        },
        data: { smallText: true, fullWidth: true },
      });
      expect(res.ok()).toBe(true);
      await page.reload();
      await expect(page.locator(".page.mode-full")).toHaveClass(/page--small-text/);
      await expect(title(page)).toBeVisible();
      await expect.poll(() => fontSize(page, ".page-title")).toBeLessThan(before.title);
      // Editable text keeps its size: iOS zooms into anything under 16px.
      await expect.poll(() => fontSize(page, body)).toBe(before.body);
      expect(before.body).toBeGreaterThanOrEqual(16);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });
  });
}
