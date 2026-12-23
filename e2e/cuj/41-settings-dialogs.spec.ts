import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

async function openWorkspace(context: BrowserContext, page: Page): Promise<string> {
  const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("settings"), name: "Settings Tester" });
  const base = `/u/${accountIndex}/w/${slug}`;
  await page.setViewportSize({ width: 1300, height: 850 });
  await page.goto(base);
  return base;
}

test.describe("CUJ-41 Settings, workspace menu and invite", () => {
  test("workspace menu opens Settings; token and teamspace dialogs close on Escape and backdrop", async ({
    page,
    context,
  }) => {
    await openWorkspace(context, page);
    const switcher = page.locator(".account-switcher__trigger");
    await switcher.click();
    await page.locator(".account-switcher__popover").getByRole("link", { name: "Settings", exact: true }).click();
    const tabs = page.getByRole("navigation", { name: "Settings sections" });

    await tabs.getByRole("link", { name: "API tokens" }).click();
    const create = page.getByRole("button", { name: "New token" });
    await create.click();
    const dialog = page.getByRole("dialog", { name: "Create API token" });
    await expect(dialog.getByLabel("Name")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(create).toBeFocused();
    await create.click();
    await page.mouse.click(10, 10);
    await expect(dialog).toBeHidden();

    await tabs.getByRole("link", { name: "Teamspaces" }).click();
    await page.getByRole("button", { name: "New teamspace" }).click();
    const team = page.getByRole("dialog", { name: "Create teamspace" });
    await expect(team.getByLabel("Name")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(team).toBeHidden();

    // The Settings modal covers the switcher.
    await page.getByRole("button", { name: "Close settings" }).click();
    await switcher.click();
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page.getByRole("dialog", { name: "Create workspace" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(switcher).toBeFocused();
  });

  test("offline: tabs show a friendly state and a theme change sticks", async ({ page, context }) => {
    const base = await openWorkspace(context, page);
    await page.goto(`${base}/settings/appearance`);
    const html = page.locator("html");
    await page.getByRole("button", { name: "Light", exact: true }).click();
    await expect(html).toHaveAttribute("data-theme", "light");
    const tabs = page.getByRole("navigation", { name: "Settings sections" });

    await context.setOffline(true);
    await tabs.getByRole("link", { name: "Members" }).click();
    await expect(page.getByText("Connect to the internet to see this")).toBeVisible();
    await expect(page.getByText("OFFLINE_NOT_CACHED")).toHaveCount(0);
    await tabs.getByRole("link", { name: "Teamspaces" }).click();
    await expect(page.getByText("Connect to the internet to see this")).toBeVisible();
    await expect(page.getByText("No teamspaces yet.")).toHaveCount(0);
    // The tab recovers by itself once the connection returns.
    await context.setOffline(false);
    await expect(page.getByRole("button", { name: "New teamspace" })).toBeVisible();
    await expect(page.getByText("Connect to the internet to see this")).toHaveCount(0);
    await context.setOffline(true);

    await tabs.getByRole("link", { name: "Appearance" }).click();
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    await expect(html).toHaveAttribute("data-theme", "dark");

    const saved = page.waitForResponse((r) => r.url().endsWith("/api/v1/me/prefs") && r.request().method() === "PUT");
    await context.setOffline(false);
    expect((await saved).ok()).toBe(true);
    await page.reload();
    await expect(page.getByRole("button", { name: "Dark", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(html).toHaveAttribute("data-theme", "dark");
  });

  test("a second tab follows the theme and its next change is not dropped", async ({ page, context }) => {
    const base = await openWorkspace(context, page);
    await page.goto(`${base}/settings/appearance`);
    const other = await context.newPage();
    await other.goto(`${base}/settings/appearance`);
    await expect(other.getByRole("button", { name: "Rose" })).toBeVisible();

    await other.getByRole("button", { name: "Light", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.getByRole("button", { name: "Rose" }).click();
    for (const tab of [page, other]) {
      await expect(tab.locator("html")).toHaveAttribute("data-accent", "rose");
      await expect(tab.locator("html")).toHaveAttribute("data-theme", "light");
    }
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-accent", "rose");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });

  test("a bad invite link explains itself and links home", async ({ page, context }) => {
    await openWorkspace(context, page);
    await page.goto("/invite/badtoken");
    await expect(page.getByText("This invite link is invalid or has expired")).toBeVisible();
    await page.getByRole("link", { name: "Go to your workspace" }).click();
    await expect(page).toHaveURL(/\/u\/\d+\/w\//);
  });
});
