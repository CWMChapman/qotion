import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Sidebar" });
const tabs = (page: Page) => page.getByRole("navigation", { name: "Settings sections" });

async function setup(page: Page): Promise<string> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj75"), name: "Dialog Tester" });
  const base = `/u/${user.accountIndex}/w/${user.slug}`;
  await page.goto(base);
  return base;
}

async function box(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const result = await locator.boundingBox();
  if (result === null) throw new Error("element has no bounding box");
  return result;
}

async function trashPage(page: Page, title: string): Promise<void> {
  const before = page.url();
  await sidebar(page).getByRole("button", { name: "New page", exact: true }).click();
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const pageId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  const saved = page.waitForResponse(
    (res) => res.request().method() === "PATCH" && res.url().includes(`/pages/${pageId}`) && res.ok(),
  );
  await page.getByLabel("Page title").fill(title);
  await saved;
  const row = sidebar(page).locator(`[data-page-id="${pageId}"]`);
  await row.hover();
  await row.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Move to Trash" }).click();
  await expect(row).toHaveCount(0);
}

test.describe("CUJ-75 dialogs and settings", () => {
  test("personal Members note opens Create workspace, which traps and restores focus; invite and revoke", async ({
    page,
    browser,
  }) => {
    const base = await setup(page);
    await page.goto(`${base}/settings/members`);
    await expect(page.getByText("Your personal workspace is just for you.")).toBeVisible();
    const open = page.locator(".members-tab__personal").getByRole("button", { name: "Create workspace" });
    const create = page.getByRole("dialog", { name: "Create workspace" });
    await open.click();
    await expect(create.getByLabel("Workspace name")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(create).toBeHidden();
    await expect(open).toBeFocused();

    // The Settings modal covers the switcher.
    await page.getByRole("button", { name: "Close settings" }).click();
    const switcher = page.locator(".account-switcher__trigger");
    await switcher.click();
    await page.locator(".account-switcher__popover").getByRole("button", { name: "Create workspace" }).click();
    await expect(create.getByLabel("Workspace name")).toBeFocused();
    for (let i = 0; i < 10; i += 1) {
      await page.keyboard.press("Tab");
      await expect(create.locator(":focus")).toHaveCount(1);
    }
    await page.keyboard.press("Escape");
    await expect(create).toBeHidden();
    await expect(switcher).toBeFocused();

    await page.goto(`${base}/settings/members`);
    await open.click();
    await create.getByLabel("Workspace name").fill("Shared Co");
    await create.getByRole("button", { name: "Create", exact: true }).click();
    await expect(switcher).toContainText("Shared Co");
    await switcher.click();
    await page.locator(".account-switcher__popover").getByRole("link", { name: "Settings", exact: true }).click();
    await tabs(page).getByRole("link", { name: "Members" }).click();

    const inviteButton = page.getByRole("button", { name: "Invite member" });
    await inviteButton.click();
    await page.getByRole("button", { name: "Create invite" }).click();
    const created = page.getByRole("dialog", { name: "Invitation created" });
    await expect(created.getByRole("button", { name: "Copy" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(created).toBeHidden();
    await expect(inviteButton).toBeFocused();

    const revoke = page.getByRole("button", { name: /^Revoke invitation/ });
    await revoke.click();
    const confirm = page.getByRole("dialog", { name: "Revoke invitation?" });
    await confirm.getByRole("button", { name: "Revoke" }).click();
    await expect(revoke).toHaveCount(0);

    // The only owner cannot leave, so a second owner joins before the Leave dialog is opened.
    await inviteButton.click();
    await page.getByRole("button", { name: "Create invite" }).click();
    const link = await page.getByTestId("invite-link").inputValue();
    await page.keyboard.press("Escape");
    const other = await browser.newContext();
    try {
      await signIn(other, { email: uniqueEmail("cuj75b"), name: "Second Owner" });
      const invitee = await other.newPage();
      await invitee.goto(link);
      await invitee.getByRole("button", { name: "Join", exact: true }).click();
      await expect(invitee).toHaveURL(/\/u\/0\/w\/[^/]+$/);
    } finally {
      await other.close();
    }
    await page.reload();
    const role = page.getByRole("combobox", { name: "Role for Second Owner" });
    await role.selectOption("owner");
    await expect(role).toHaveValue("owner");
    await expect(role).toBeEnabled();

    await page.getByRole("button", { name: "Leave workspace" }).click();
    const leave = page.getByRole("dialog", { name: "Leave workspace?" });
    await leave.getByRole("button", { name: "Cancel" }).click();
    await expect(leave).toBeHidden();
  });

  test("token: Copy is focused, backdrop keeps the secret, revoke asks first", async ({ page }) => {
    const base = await setup(page);
    await page.goto(`${base}/settings/api-tokens`);
    await page.getByRole("button", { name: "New token" }).click();
    const dialog = page.getByRole("dialog", { name: /^(Create API token|Token created)$/ });
    await dialog.getByLabel("Name").fill("ci token");
    await dialog.getByRole("button", { name: "Create token" }).click();
    await expect(dialog.getByRole("button", { name: "Copy" })).toBeFocused();
    await page.mouse.click(10, 10);
    await expect(dialog.locator(".token-dialog__secret")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    const revoke = page.locator(".api-tokens-tab__revoke");
    const confirm = page.getByRole("dialog", { name: "Revoke token?" });
    await revoke.click();
    await expect(confirm).toContainText("ci token");
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(revoke).toHaveCount(1);
    await revoke.click();
    await confirm.getByRole("button", { name: "Revoke" }).click();
    await expect(revoke).toHaveCount(0);
  });

  test("long teamspace name, appearance labels and the Saved toast", async ({ page }) => {
    const base = await setup(page);
    await page.goto(`${base}/settings/teams`);
    await page.getByRole("button", { name: "New teamspace" }).click();
    const dialog = page.getByRole("dialog", { name: "Create teamspace" });
    const name = "W".repeat(80);
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByRole("button", { name: "Create" }).click();
    const row = page.locator(".team-row").filter({ hasText: name });
    const edit = row.getByRole("button", { name: "Edit" });
    await expect(edit).toBeInViewport({ ratio: 1 });
    await expect(row.locator(".team-row__name")).toHaveAttribute("title", name);
    await edit.click();
    const editing = page.getByRole("dialog", { name: "Edit teamspace" });
    await editing.getByLabel("Visibility").selectOption("private");
    await editing.getByRole("button", { name: "Save" }).click();
    await expect(editing.getByRole("button", { name: "Confirm" })).toBeFocused();
    await page.keyboard.press("Escape");

    await tabs(page).getByRole("link", { name: "Appearance" }).click();
    for (const mode of ["Light", "Dark", "System"]) {
      const gaps = await page.getByRole("button", { name: mode, exact: true }).evaluate((button) => {
        const range = document.createRange();
        range.selectNodeContents(button);
        const text = range.getBoundingClientRect();
        const outer = button.getBoundingClientRect();
        return Math.abs(text.top - outer.top - (outer.bottom - text.bottom));
      });
      expect(gaps).toBeLessThanOrEqual(2);
    }
    await expect(page.getByText("l1", { exact: true })).toHaveCount(0);

    await tabs(page).getByRole("link", { name: "My account" }).click();
    const save = page.getByRole("button", { name: "Save", exact: true });
    const input = page.getByLabel("Preferred name");
    await input.fill("Renamed Tester");
    const before = (await box(input)).y;
    await save.click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
    // Save leaves once the form is clean; the toast and its going must not shift the form.
    await expect(save).toHaveCount(0);
    expect((await box(input)).y).toBe(before);
  });

  test("Delete forever: long title stays inside the dialog, Escape returns focus", async ({ page }) => {
    await setup(page);
    await trashPage(page, "x".repeat(150));
    await page.getByRole("link", { name: "Trash", exact: true }).click();
    const trigger = page.locator(".trash-panel__row").getByRole("button", { name: /^Delete forever/ });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Delete forever?" });
    const outer = await box(dialog);
    for (const part of [dialog.locator(".confirm-dialog__title"), dialog.locator(".confirm-dialog__text")]) {
      const inner = await box(part);
      expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
      expect(await part.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});
