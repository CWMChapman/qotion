import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const titleField = (page: Page) => page.getByLabel("Page title");
const editorOf = (page: Page) => page.locator('.page-body .bn-editor[contenteditable="true"]');

async function openApp(page: Page, context: BrowserContext): Promise<void> {
  await page.setViewportSize({ width: 1300, height: 850 });
  const user = await signIn(context, { email: uniqueEmail("title"), name: "Title Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await expect(page.getByRole("button", { name: "New page", exact: true })).toBeVisible();
}

async function newPage(page: Page): Promise<void> {
  const before = page.url();
  await page.keyboard.press("ControlOrMeta+Shift+N");
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(titleField(page)).toHaveValue("");
  await expect(titleField(page)).toBeFocused();
}

const titlePatched = (page: Page, includes: string) =>
  page.waitForResponse(
    (res) => res.request().method() === "PATCH" && (res.request().postData() ?? "").includes(includes) && res.status() === 200,
  );

async function paste(page: Page, text: string): Promise<void> {
  await page.evaluate((value) => navigator.clipboard.writeText(value), text);
  await page.keyboard.press("ControlOrMeta+V");
}

test.describe("CUJ-60 page title and trash banner", () => {
  test("the trash banner is a red bar with white text in light and dark, and restores", async ({ page, context }) => {
    await openApp(page, context);
    await newPage(page);
    const saved = titlePatched(page, "Bin me");
    await page.keyboard.type("Bin me");
    await saved;
    await page.getByRole("button", { name: "Page actions" }).click();
    await page.getByRole("menuitem", { name: /Move to Trash/i }).click();
    const banner = page.locator(".trashed-banner");
    const restore = banner.getByRole("button", { name: "Restore page" });
    await expect(restore).toBeVisible();

    const colours = () =>
      banner.evaluate((el) => {
        const probe = document.createElement("span");
        probe.style.color = "var(--danger)";
        el.append(probe);
        const red = getComputedStyle(probe).color;
        probe.remove();
        const style = getComputedStyle(el);
        return { red, background: style.backgroundColor, text: style.color };
      });
    for (const theme of ["light", "dark"]) {
      if (theme === "dark") await page.keyboard.press("ControlOrMeta+Shift+L");
      await expect
        .poll(async () => {
          const { red, background, text } = await colours();
          return background === red && background !== "rgba(0, 0, 0, 0)" && text === "rgb(255, 255, 255)";
        })
        .toBe(true);
      await expect(restore).toHaveCSS("color", "rgb(255, 255, 255)");
    }
    await restore.click();
    await expect(banner).toHaveCount(0);
  });

  test("a title edited offline stays and is saved on reconnect", async ({ page, context }) => {
    await openApp(page, context);
    await newPage(page);
    const first = titlePatched(page, "Online title");
    await page.keyboard.type("Online title");
    await first;
    await expect(editorOf(page)).toBeVisible({ timeout: 15_000 });
    await context.setOffline(true);
    await page.keyboard.type(" plus offline");
    await expect(page.getByText("The title will be saved when you reconnect.")).toBeVisible();
    await page.waitForTimeout(2000);
    await expect(titleField(page)).toHaveValue("Online title plus offline");
    const later = titlePatched(page, "plus offline");
    await context.setOffline(false);
    await later;
    await page.reload();
    await expect(titleField(page)).toHaveValue("Online title plus offline");
  });

  test("pasted titles are cut at 2,000 characters and line breaks become spaces", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openApp(page, context);
    await newPage(page);
    await paste(page, "Line one\nLine two\n\nLine three");
    await expect(titleField(page)).toHaveValue("Line one Line two Line three");

    await page.keyboard.press("ControlOrMeta+A");
    const saved = titlePatched(page, "xxxx");
    await paste(page, "x".repeat(2300));
    await expect(page.getByText("Titles can be up to 2,000 characters")).toBeVisible();
    await expect.poll(async () => (await titleField(page).inputValue()).length).toBe(2000);
    await saved;
    await page.waitForTimeout(1500);
    expect((await titleField(page).inputValue()).length).toBe(2000);
    await page.reload();
    await expect.poll(async () => (await titleField(page).inputValue()).length).toBe(2000);
  });

  for (const delayMs of [0, 2000]) {
    test(`Enter on a new page is honoured at once (collab delayed ${delayMs}ms)`, async ({ page, context }) => {
      if (delayMs > 0) {
        await page.routeWebSocket(/\/collab/, async (ws) => {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          ws.connectToServer();
        });
      }
      await openApp(page, context);
      await newPage(page);
      await page.keyboard.type("Fast title");
      await page.keyboard.press("Enter");
      await page.keyboard.type("body words");
      await expect(editorOf(page).locator(".bn-block-content").first()).toHaveText("body words", { timeout: 15_000 });
      await expect(titleField(page)).toHaveValue("Fast title");
    });
  }

  test("title edge lines up with the body; icon picks keep or return focus as expected", async ({ page, context }) => {
    await openApp(page, context);
    await newPage(page);
    const saved = titlePatched(page, "Icons");
    await page.keyboard.type("Icons");
    await page.keyboard.press("Enter");
    await page.keyboard.type("body");
    await saved;
    await expect(titleField(page)).toHaveAttribute("dir", "auto");
    const titleLeft = await titleField(page).evaluate(
      (el) => el.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(el).paddingLeft),
    );
    const bodyLeft = await editorOf(page)
      .locator(".bn-inline-content")
      .first()
      .evaluate((el) => el.getBoundingClientRect().left);
    expect(Math.abs(titleLeft - bodyLeft)).toBeLessThanOrEqual(1);

    await titleField(page).hover();
    await page.getByRole("button", { name: "Add icon" }).click();
    const picker = page.getByRole("dialog", { name: "Choose page icon" });
    await page.getByRole("searchbox", { name: "Search emoji" }).fill("rocket");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Change page icon" })).toHaveText("🚀");
    await expect(titleField(page)).toBeFocused();
    await expect(titleField(page)).toHaveValue("Icons");

    const icon = page.getByRole("button", { name: "Change page icon" });
    await icon.click();
    const random = picker.getByRole("button", { name: "Random" });
    // Icon writes are queued; wait for the last one so the reload does not cancel it.
    const written: string[] = [];
    page.on("response", (res) => {
      if (res.request().method() === "PATCH" && res.ok() && res.url().includes("/pages/")) written.push(res.request().postData() ?? "");
    });
    await random.click();
    await expect(icon).not.toHaveText("🚀");
    const afterFirst = await icon.innerText();
    await random.click();
    await expect(icon).not.toHaveText(afterFirst);
    await expect(picker).toBeVisible();
    const shown = await icon.innerText();
    await expect.poll(() => written.some((body) => body.includes(shown))).toBe(true);
    await page.reload();
    await expect(page.getByRole("button", { name: "Change page icon" })).toHaveText(shown);
  });
});
