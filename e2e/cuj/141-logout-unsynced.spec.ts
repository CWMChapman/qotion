import { expect as baseExpect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const expect = baseExpect.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 90_000 });

const editor = (page: Page) => page.locator(".page-body [contenteditable]").first();
const dialog = (page: Page) => page.getByRole("dialog", { name: "Unsynced changes" });

async function logOut(page: Page): Promise<void> {
  const popover = page.locator(".account-switcher__popover");
  if (!(await popover.isVisible())) await page.locator(".account-switcher__trigger").click();
  await popover.getByRole("button", { name: /^Log out / }).click();
}

/** A fresh user on a new page, whose collab socket stops delivering edits while `blocked` is true. */
async function setup(page: Page): Promise<{ home: string; socket: { block(): void; unblock(): void } }> {
  let blocked = false;
  const closers: Array<() => Promise<void>> = [];
  await page.routeWebSocket(/\/collab/, (ws) => {
    if (blocked) return void ws.close();
    const server = ws.connectToServer();
    closers.push(() => ws.close());
    ws.onMessage((message) => {
      if (!blocked) server.send(message);
    });
    server.onMessage((message) => ws.send(message));
  });
  const user = await signIn(page.context(), { email: uniqueEmail("cuj141"), name: "Lou Out" });
  const home = `/u/${user.accountIndex}/w/${user.slug}`;
  await page.goto(home);
  const socket = {
    block: () => void (blocked = true),
    unblock: () => {
      blocked = false;
      // Reconnect, so edits swallowed while blocked are sent again.
      for (const close of closers.splice(0)) void close();
    },
  };
  return { home, socket };
}

test("log out keeps unsynced text unless confirmed, and goes through once synced", async ({ page, context }) => {
  const { socket } = await setup(page);
  await page.getByRole("button", { name: /^New page/ }).first().click();
  await expect(editor(page)).toBeVisible();
  await editor(page).click();
  await page.keyboard.type("saved line");
  await page.keyboard.press("Enter");

  socket.block();
  await page.keyboard.type("unsynced line");
  await logOut(page);
  await expect(dialog(page)).toContainText("synced yet");
  await expect(dialog(page).getByRole("button", { name: "Log out anyway" })).toBeVisible();
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(editor(page)).toContainText("unsynced line");

  await context.setOffline(true);
  // Offline the menu says why, and Log out is off.
  const menu = page.locator(".account-switcher__popover");
  await page.locator(".account-switcher__trigger").click();
  await expect(menu).toContainText("Logging out needs a connection");
  await expect(menu.getByRole("button", { name: /^Log out / })).toBeDisabled();
  await page.keyboard.press("Escape");
  await context.setOffline(false);

  await expect(page.getByText(/Syncing \d/)).toBeVisible();
  socket.unblock();
  await expect(page.getByText(/Syncing \d/)).toHaveCount(0);
  await logOut(page);
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(dialog(page)).toHaveCount(0);
});

test("Cmd+[ goes back and Cmd+] goes forward", async ({ page }) => {
  const { home } = await setup(page);
  await page.getByRole("button", { name: /^New page/ }).first().click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const pageUrl = page.url();
  await expect(editor(page)).toBeVisible();
  await page.getByRole("navigation", { name: "Sidebar" }).getByRole("link", { name: "Home" }).click();
  await expect(page).toHaveURL(new RegExp(`${home}$`));
  await page.getByRole("navigation", { name: "Sidebar" }).getByRole("link", { name: /Untitled|New page/ }).first().click();
  await expect(page).toHaveURL(pageUrl);

  // The shortcut stays out of text fields, so take focus off the editor first.
  await expect(editor(page)).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ControlOrMeta+[");
  await expect(page).toHaveURL(new RegExp(`${home}$`));
  await page.keyboard.press("ControlOrMeta+]");
  await expect(page).toHaveURL(pageUrl);
});
