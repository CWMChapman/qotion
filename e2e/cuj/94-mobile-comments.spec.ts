import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

async function openNewPage(page: Page): Promise<void> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj94"), name: "Rosa Reader" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await expect(page.locator(".scroller")).toBeVisible();
  const before = page.url();
  await page.keyboard.press("ControlOrMeta+Shift+N");
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(page.getByLabel("Page title")).toBeFocused();
}

async function openComments(page: Page): Promise<{ panel: Locator; composer: Locator; sheet: Locator }> {
  await openNewPage(page);
  await page.locator(".topbar").getByRole("button", { name: "Page actions" }).tap();
  await page.getByRole("menuitem", { name: /^Comments/ }).tap();
  const panel = page.getByRole("region", { name: "Comments panel" });
  await expect(panel).toBeVisible();
  const composer = panel.getByRole("textbox", { name: "Comment on this page" });
  return { panel, composer, sheet: page.getByRole("dialog", { name: "Comments" }) };
}

async function post(panel: Locator, composer: Locator, text: string): Promise<void> {
  await composer.fill(text);
  // The saved thread replaces the optimistic one: wait before using what is in it.
  const saved = panel.page().waitForResponse((res) => res.url().endsWith("/api/v1/comments/threads") && res.request().method() === "POST");
  await panel.getByRole("button", { name: "Comment", exact: true }).tap();
  await saved;
  await expect(panel.getByRole("region", { name: "Comment thread" })).toHaveCount(1);
}

async function expectTarget(target: Locator): Promise<void> {
  const box = (await target.boundingBox())!;
  expect(Math.round(box.height)).toBeGreaterThanOrEqual(44);
  expect(Math.round(box.width)).toBeGreaterThanOrEqual(44);
}

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-94 mobile comments, ${name}`, () => {
    test.use(device);

    test("CM-01: Return types a newline and Send posts one comment", async ({ page }) => {
      const { panel, composer } = await openComments(page);
      await composer.tap();
      await composer.pressSequentially("a");
      await composer.press("Enter");
      await composer.pressSequentially("b");
      await expect(composer).toHaveValue("a\nb");
      await expect(panel.getByRole("region", { name: "Comment thread" })).toHaveCount(0);
      await panel.getByRole("button", { name: "Comment", exact: true }).tap();
      const thread = panel.getByRole("region", { name: "Comment thread" });
      await expect(thread).toHaveCount(1);
      await expect(thread.locator(".comments-body")).toHaveText("a\nb", { useInnerText: true });
    });

    test("CM-02: every button is 44px and the menu edits, copies and deletes", async ({ page }) => {
      const { panel, composer } = await openComments(page);
      await post(panel, composer, "first");
      await panel.getByRole("textbox", { name: "Reply" }).fill("second");
      await expect(panel.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
      for (const button of await panel.locator("button:visible, [role=tab]:visible").all()) await expectTarget(button);

      const menu = panel.getByRole("button", { name: "Comment actions" });
      await menu.tap();
      await expect(page.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
      await page.getByRole("menuitem", { name: "Edit" }).tap();
      const editor = panel.getByRole("textbox", { name: "Edit comment" });
      await expect(editor).toBeFocused();
      await expectTarget(panel.getByRole("button", { name: "Save" }));
      await expectTarget(panel.getByRole("button", { name: "Cancel" }));
      await panel.getByRole("button", { name: "Cancel" }).tap();

      await menu.tap();
      await page.getByRole("menuitem", { name: "Delete" }).tap();
      await expect(panel.locator(".comments-body")).toHaveCount(0);
      await expect(page.locator(".toast", { hasText: "Comment deleted" })).toBeVisible();
    });

    test("CM-03: a full sheet with a back button, which Back closes", async ({ page }) => {
      const { panel, sheet } = await openComments(page);
      const url = page.url();
      const back = sheet.getByRole("button", { name: "Close comments" });
      await expectTarget(back);
      await expect.poll(async () => (await back.boundingBox())!.x).toBeLessThan(20);
      await page.goBack();
      await expect(panel).toHaveCount(0);
      expect(page.url()).toBe(url);
    });

    test("CM-04: no autofocus, composer at the bottom, mentions above it", async ({ page }) => {
      const { composer, sheet } = await openComments(page);
      expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("TEXTAREA");
      const height = page.viewportSize()!.height;
      await expect
        .poll(async () => {
          const box = (await sheet.locator(".comments-panel__compose").boundingBox())!;
          return Math.round(box.y + box.height);
        })
        .toBe(height);
      await composer.tap();
      await composer.pressSequentially("@Ro");
      const list = page.getByRole("listbox", { name: "Mention suggestions" });
      await expect(list).toBeVisible();
      const listBox = (await list.boundingBox())!;
      expect(listBox.y + listBox.height).toBeLessThanOrEqual((await composer.boundingBox())!.y);
      await expectTarget(list.getByRole("option").first());
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  });
}

test.describe("CUJ-94 desktop is unchanged", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("side drawer, autofocus, Enter submits, comment menu", async ({ page }) => {
    await openNewPage(page);
    await page.locator(".topbar").getByRole("button", { name: "Comments", exact: true }).click();
    const panel = page.getByRole("region", { name: "Comments panel" });
    await expect(panel).toHaveCSS("width", "360px");
    const composer = panel.getByRole("textbox", { name: "Comment on this page" });
    await expect(composer).toBeFocused();
    await composer.fill("desktop");
    await composer.press("Enter");
    await expect(panel.getByRole("button", { name: "Resolve thread" })).toHaveText("Resolve");
    await panel.getByRole("button", { name: "Comment actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Comments" })).toHaveCount(0);
  });
});
