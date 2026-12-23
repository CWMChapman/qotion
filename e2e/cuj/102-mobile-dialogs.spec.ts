import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

async function openSettings(page: Page, context: BrowserContext, section: string): Promise<string> {
  const user = await signIn(context, { email: uniqueEmail("cuj102"), name: "Dialog Mobile" });
  const base = `/u/${user.accountIndex}/w/${user.slug}`;
  await page.goto(`${base}/settings/${section}`);
  return base;
}

/** Visible buttons and selects of the open section that are under 44px tall. */
const shortControls = (page: Page) =>
  page.locator(".settings__content").evaluate((root) =>
    [...root.querySelectorAll("button, select")]
      .map((el) => ({ name: el.className || el.textContent, height: el.getBoundingClientRect().height }))
      .filter((control) => control.height > 0 && control.height < 43.99),
  );

/** The sheet sits on the bottom edge, and each of its buttons is a full-width 48px row. */
async function expectBottomSheet(page: Page): Promise<void> {
  const { width, height } = page.viewportSize()!;
  const sheet = page.locator(".sheet--bottom");
  await expect.poll(async () => Math.round((await sheet.boundingBox())!.y + (await sheet.boundingBox())!.height)).toBe(height);
  await expect(sheet.locator(".dialog-sheet__actions button")).toHaveCount(2);
  await expect(page.getByRole("dialog")).toHaveCount(1);
  for (const button of await sheet.locator(".dialog-sheet__actions button").all()) {
    const box = (await button.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(48);
    expect(box.width).toBeGreaterThanOrEqual(width - 48);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
  }
}

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-102 mobile dialogs, ${name}`, () => {
    test.use(device);

    test("delete forever confirms in a bottom sheet with stacked buttons", async ({ page, context }) => {
      test.setTimeout(90_000);
      const user = await signIn(context, { email: uniqueEmail("cuj102t"), name: "Dialog Trash" });
      const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
      const auth = { "X-TN-Account": String(user.accountIndex), "X-TN-User": user.userId };
      const api = `/api/v1/workspaces/${user.workspaceId}/pages`;
      const post = async (path: string, data: object): Promise<unknown> => {
        const headers = { ...auth, Origin: origin, "X-TN-Mutation-Id": randomUUID() };
        const res = await context.request.post(`${api}${path}`, { headers, data });
        expect(res.ok(), `${path} ${res.status()}`).toBe(true);
        return res.json();
      };
      const tree = (await (await context.request.get(`${api}/tree`, { headers: auth })).json()) as { teams: Array<{ id: string }> };
      const made = (await post("", { teamId: tree.teams[0]!.id, parentPageId: null, afterId: null, title: "Doomed" })) as { page: { id: string } };
      await post(`/${made.page.id}/trash`, {});

      await page.goto(`/u/${user.accountIndex}/w/${user.slug}/trash`);
      await page.getByRole("button", { name: /delete (forever|permanently)/i }).first().tap();
      const dialog = page.locator(".dialog-sheet");
      await expect(dialog).toBeVisible();
      await expectBottomSheet(page);
      const buttons = dialog.locator(".dialog-sheet__actions button");
      const cancel = (await buttons.nth(0).boundingBox())!;
      const destroy = (await buttons.nth(1).boundingBox())!;
      expect(destroy.y).toBeLessThan(cancel.y);
      await buttons.nth(0).tap();
      await expect(dialog).toHaveCount(0);
    });

    test("form dialogs are sheets that do not raise the keyboard", async ({ page, context }) => {
      test.setTimeout(90_000);
      const base = await openSettings(page, context, "teams");
      await page.getByRole("button", { name: "New teamspace" }).tap();
      const dialog = page.getByRole("dialog", { name: "Create teamspace" });
      await expect(dialog.getByRole("button", { name: "Create" })).toBeInViewport();
      await expectBottomSheet(page);
      await expect(page.locator("input:focus")).toHaveCount(0);
      await dialog.getByRole("button", { name: "Cancel" }).tap();
      await expect(dialog).toHaveCount(0);

      await page.goto(`${base}/settings/api-tokens`);
      await page.locator(".api-tokens-tab__create").tap();
      await expect(page.getByRole("dialog", { name: "Create API token" })).toBeVisible();
      await expectBottomSheet(page);
      await expect(page.locator("input:focus")).toHaveCount(0);

      // Back must not dismiss a shown secret, nor leave Settings on a second press.
      const token = page.getByRole("dialog", { name: "Token created" });
      await page.getByLabel("Name").fill("Phone");
      await page.locator(".dialog-sheet").getByRole("button", { name: "Create token" }).tap();
      await expect(token).toBeVisible();
      // The sheet swallows the popstate, so watch for it giving its history entry back.
      await page.evaluate(() => {
        const push = history.pushState.bind(history);
        history.pushState = (...args) => {
          document.body.dataset["repushed"] = String(Number(document.body.dataset["repushed"] ?? "0") + 1);
          push(...args);
        };
      });
      for (let press = 1; press <= 2; press += 1) {
        await page.evaluate(() => history.back());
        await expect(page.locator("body")).toHaveAttribute("data-repushed", String(press));
        await expect(token).toBeVisible();
      }
      expect(page.url()).toContain("/settings/api-tokens");
    });

    test("Create workspace is a sheet, and a second member's row controls are 44px", async ({ page, context, browser }) => {
      test.setTimeout(120_000);
      // The settings sheet covers the app, so the drawer is opened from Home.
      const base = await openSettings(page, context, "appearance");
      await page.goto(base);
      await page.getByRole("button", { name: /open sidebar|menu/i }).first().tap();
      await page.locator(".account-switcher__trigger").tap();
      await page.getByRole("button", { name: "Create workspace" }).tap();
      const dialog = page.getByRole("dialog", { name: "Create workspace" });
      await expect(dialog.getByLabel("Workspace name")).toBeVisible();
      await expectBottomSheet(page);
      await expect(page.locator("input:focus")).toHaveCount(0);
      await dialog.getByLabel("Workspace name").fill("Phone Co");
      await dialog.getByRole("button", { name: "Create", exact: true }).tap();
      await expect(dialog).toHaveCount(0);
      await expect(page).not.toHaveURL(/\/settings\//);

      await page.goto(`${new URL(page.url()).pathname}/settings/members`);
      await page.getByRole("button", { name: "Invite member" }).tap();
      await page.getByRole("button", { name: "Create invite" }).tap();
      await expect(page.getByTestId("invite-link")).toHaveValue(/\/invite\/.+/);
      const link = await page.getByTestId("invite-link").inputValue();
      const other = await browser.newContext();
      try {
        await signIn(other, { email: uniqueEmail("cuj102m"), name: "Second Member" });
        const invitee = await other.newPage();
        await invitee.goto(link);
        await invitee.getByRole("button", { name: "Join", exact: true }).tap();
        await expect(invitee).toHaveURL(/\/u\/0\/w\/[^/]+$/);
      } finally {
        await other.close();
      }

      await page.reload();
      const role = page.getByRole("combobox", { name: "Role for Second Member" });
      await expect(role).toBeVisible();
      expect((await role.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(page.getByRole("button", { name: "Leave workspace" })).toBeVisible();
      expect(await shortControls(page)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });

    test("Appearance, Members and Teamspaces controls are at least 44px", async ({ page, context }) => {
      test.setTimeout(90_000);
      const base = await openSettings(page, context, "appearance");
      for (const section of ["appearance", "members", "teams"]) {
        await page.goto(`${base}/settings/${section}`);
        await expect(page.locator(".settings__content button").first()).toBeVisible();
        await expect(page.getByText(/^Loading/)).toHaveCount(0);
        expect(await shortControls(page), section).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), section).toBe(true);
      }
    });
  });
}

test.describe("CUJ-102 dialogs, desktop", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("New teamspace is still a centred card with 30px controls", async ({ page, context }) => {
    await openSettings(page, context, "teams");
    await page.getByRole("button", { name: "New teamspace" }).click();
    await expect(page.locator(".team-dialog__card")).toBeVisible();
    await expect(page.locator(".sheet-root")).toHaveCount(0);
    await expect(page.getByLabel("Name")).toBeFocused();
    expect((await page.getByRole("button", { name: "Create", exact: true }).boundingBox())!.height).toBe(30);
  });
});
