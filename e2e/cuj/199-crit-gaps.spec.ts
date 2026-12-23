import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

async function start(page: Page, tag: string): Promise<{ email: string; home: string }> {
  const email = uniqueEmail(tag);
  const user = await signIn(page.context(), { email, name: "Crit Tester" });
  const home = `/u/${user.accountIndex}/w/${user.slug}`;
  await page.goto(home);
  await expect(page.getByText("Get started")).toBeVisible();
  return { email, home };
}

const newPage = async (page: Page): Promise<void> => {
  await page.keyboard.press("ControlOrMeta+Shift+N");
};

test("keys typed straight after the new-page shortcut keep the title and both blocks", async ({ page }) => {
  await start(page, "crit1");
  await newPage(page);
  await page.waitForTimeout(50);
  await page.keyboard.type("T20", { delay: 20 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("Alpha.", { delay: 20 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("Beta", { delay: 20 });
  await expect(page.getByLabel("Page title")).toHaveValue("T20");
  await expect(page.locator(".page-body .bn-block-content")).toHaveText(["Alpha.", "Beta"]);
});

test("a second browser lists the pages edited last, and Cmd+K Enter puts the caret on the page", async ({ page, browser }) => {
  const { email, home } = await start(page, "crit2");
  await newPage(page);
  await expect(page.getByLabel("Page title")).toBeFocused();
  await page.keyboard.type("Meeting notes");
  await expect(page.locator(".sidebar").getByText("Meeting notes")).toBeVisible();
  await page.waitForTimeout(1500);

  const other = await browser.newContext();
  await signIn(other, { email, name: "Crit Tester" });
  const second = await other.newPage();
  await second.goto(home);
  await expect(second.getByText("Recently edited")).toBeVisible();
  await expect(second.locator(".home-card-title")).toHaveText(["Meeting notes"]);
  await second.keyboard.press("ControlOrMeta+k");
  await expect(second.getByRole("option", { name: /Meeting notes/ })).toBeVisible();
  await second.keyboard.press("Enter");
  await expect(second.locator(".page-body [contenteditable='true']")).toBeFocused();
  await other.close();
});

test("/board inserts a board grouped by a new Status property", async ({ page }) => {
  await start(page, "crit3");
  await newPage(page);
  await expect(page.getByLabel("Page title")).toBeFocused();
  await page.keyboard.type("Plan");
  await page.keyboard.press("Enter");
  await expect(page.locator(".page-body [contenteditable='true']")).toBeFocused();
  await page.keyboard.type("/board", { delay: 40 });
  await page.getByRole("option", { name: /Board view/ }).click();
  await expect(page.locator(".b-head")).toContainText(["Not started", "In progress", "Done"]);
  await expect(page.getByRole("tab", { name: "Table" })).toHaveCount(0);
});

test("trashing from the sidebar keeps focus in the sidebar", async ({ page }) => {
  await start(page, "crit8");
  for (const title of ["Keep", "Drop"]) {
    await newPage(page);
    await expect(page.getByLabel("Page title")).toBeFocused();
    await page.keyboard.type(title);
    await expect(page.locator(".sidebar").getByText(title)).toBeVisible();
  }
  await page.locator(".sidebar .sb-row", { hasText: "Drop" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to Trash" }).click();
  await expect(page.locator(".sidebar").getByText("Drop")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest(".sidebar") !== null)).toBe(true);
});
