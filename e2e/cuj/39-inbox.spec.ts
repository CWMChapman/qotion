import { expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.describe("CUJ-39 Inbox panel", () => {
  test("closes on Escape, outside click and search; duplicating a page logs no watch error", async ({
    page,
    context,
  }) => {
    const watchErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() !== "error") return;
      const text = `${msg.text()} ${msg.location().url}`;
      if (text.includes("watches")) watchErrors.push(text);
    });
    const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("inbox"), name: "Inbox Tester" });
    await page.goto(`/u/${accountIndex}/w/${slug}`);
    const sidebar = page.getByRole("navigation", { name: "Sidebar" });
    const inboxButton = sidebar.getByRole("button", { name: /^Inbox/ });
    const panel = page.getByRole("complementary", { name: "Inbox" });

    await inboxButton.click();
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(inboxButton).toBeFocused();

    await inboxButton.click();
    await expect(panel).toBeVisible();
    const view = page.viewportSize() ?? { width: 1280, height: 720 };
    await page.mouse.click(view.width - 40, view.height - 40);
    await expect(panel).toBeHidden();

    await inboxButton.click();
    await expect(panel).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await expect(page.getByRole("dialog", { name: "Search" })).toBeVisible();
    await expect(panel).toBeHidden();
    await page.keyboard.press("Escape");

    // Duplicate a page, then open its menu so the watch lookup runs for the copy.
    await sidebar.getByRole("button", { name: "New page", exact: true }).click();
    await expect(page).toHaveURL(/\/p\/[^/]+$/);
    const original = page.url();
    await page.getByRole("button", { name: "Page actions" }).click();
    await page.getByRole("menuitem", { name: "Duplicate" }).click();
    await expect.poll(() => page.url()).not.toBe(original);
    const watched = page.waitForResponse((res) => res.url().includes("/notifications/watches/"));
    await page.getByRole("button", { name: "Page actions" }).click();
    expect((await watched).ok()).toBe(true);
    await expect(page.getByRole("menuitem", { name: "Watch page" })).toBeVisible();
    expect(watchErrors).toEqual([]);
  });
});
