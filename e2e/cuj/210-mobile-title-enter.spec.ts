// MR4-1: text typed after Enter in the title must reach the body, however late the body is.
import { expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { iphone14, openDrawer } from "../helpers/mobile.ts";

// The service worker would answer the held requests itself.
test.use({ serviceWorkers: "block" });

test("desktop: an editor slower than the editor wait still gets every key typed after Enter", async ({ page, context }) => {
  const user = await signIn(context, { email: `vo-cuj210d-${Date.now()}@test.local`, name: "Slow Chunk" });
  await page.clock.install();
  let release = (): void => undefined;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(/CollabEditor[^/]*\.(tsx|js)/, async (route) => {
    await released;
    await route.continue();
  });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  await page.waitForURL(/\/p\//);
  const title = page.locator(".page-title");
  await expect(title).toBeFocused();
  await page.keyboard.type("Short");
  // The column being typed in is not blanked while the body is on its way.
  await expect(page.locator(".page-inner")).toHaveCSS("animation-name", "none");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Body paragraph");
  await page.clock.fastForward(11_000);
  await page.keyboard.type(" one");
  release();
  await expect(page.locator(".page-body .ProseMirror")).toHaveText("Body paragraph one");
  await expect(title).toHaveValue("Short");
});

test("desktop: going back while the editor loads leaves the keys with the page they were typed on", async ({ page, context }) => {
  const user = await signIn(context, { email: `vo-cuj210b-${Date.now()}@test.local`, name: "Back Early" });
  let release = (): void => undefined;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(/CollabEditor[^/]*\.(tsx|js)/, async (route) => {
    await released;
    await route.continue();
  });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  const newPage = page.getByRole("button", { name: "New page in General", exact: true });
  const title = page.locator(".page-title");
  await newPage.click();
  await page.waitForURL(/\/p\//);
  const first = page.url();
  await title.fill("Other");
  await newPage.click();
  await page.waitForURL((url) => url.href !== first);
  await expect(title).toHaveValue("");
  await title.pressSequentially("Short");
  await page.keyboard.press("Enter");
  await page.keyboard.type("abc");
  await page.goBack();
  await expect(title).toHaveValue("Other");
  release();
  await expect(page.locator(".page-body .ProseMirror")).toHaveText("");
  await page.goForward();
  await expect(title).toHaveValue("Shortabc");
});

test.describe("phone", () => {
  test.use(iphone14);

  test("text typed after Enter while the comments are still loading goes into the body", async ({ page, context }) => {
    const user = await signIn(context, { email: `vo-cuj210-${Date.now()}@test.local`, name: "Slow Comments" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
    let release = (): void => undefined;
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/v1/comments?*", async (route) => {
      await released;
      await route.continue();
    });
    await openDrawer(page);
    await page.locator(".sidebar").getByRole("button", { name: "New page in General" }).tap();
    await page.waitForURL(/\/p\//);
    await page.locator(".page-title").fill("Short");
    // The editor is there, still out of sight.
    await expect(page.locator(".page-body-hold--waiting .ProseMirror")).toBeAttached();
    await page.keyboard.press("Enter");
    await page.keyboard.type("Body paragraph one");
    release();
    await expect(page.locator(".page-body .ProseMirror")).toHaveText("Body paragraph one");
    await expect(page.locator(".page-title")).toHaveValue("Short");
  });
});
