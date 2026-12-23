import { mkdirSync } from "node:fs";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, openDrawer } from "../helpers/mobile.ts";

const SHOTS = process.env["ST56_SHOTS"];
const LONG = "Northwind Research and Design Collective";
const PAGES = [
  { id: "workspace", title: "General" },
  { id: "members", title: "Members" },
  { id: "teams", title: "Teamspaces" },
] as const;

/** A signed-in user with their personal workspace and a second one that has an icon and a long name. */
async function seed(context: BrowserContext) {
  const user = await signIn(context, { email: uniqueEmail("cuj200"), name: "Identity Tester" });
  const headers = {
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
  };
  const created = await context.request.post("/api/v1/workspaces", { headers, data: { name: LONG } });
  expect(created.ok(), await created.text()).toBe(true);
  const { workspace } = (await created.json()) as { workspace: { id: string; slug: string } };
  const patched = await context.request.patch(`/api/v1/workspaces/${workspace.id}`, { headers, data: { icon: "🚀" } });
  expect(patched.ok(), await patched.text()).toBe(true);
  return { first: `/u/${user.accountIndex}/w/${user.slug}`, second: `/u/${user.accountIndex}/w/${workspace.slug}` };
}

const navIdentity = (page: Page) => page.locator(".workspace-identity--nav");
const pageIdentity = (page: Page) => page.locator(".workspace-identity--page");

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled" });
}

/** One identity above the content, one h1, and the h1 is the section's name only. */
async function expectPage(page: Page, title: string, name: string): Promise<void> {
  await expect(page.getByRole("heading", { level: 1 }).filter({ visible: true }).last()).toHaveText(title);
  await expect(pageIdentity(page)).toHaveCount(1);
  await expect(pageIdentity(page)).toHaveAttribute("title", name);
  await expect(pageIdentity(page)).toContainText(name);
  await expect(page.locator(".settings").getByRole("heading", { name: title, exact: true })).toHaveCount(1);
}

/** Waits for the section's own content, so a screenshot never shows a skeleton. */
async function loaded(page: Page): Promise<void> {
  await expect(page.locator(".settings__content [aria-busy='true'], .settings__content .skeleton")).toHaveCount(0);
  await page.waitForLoadState("networkidle");
}

for (const theme of ["light", "dark"] as const) {
  test(`CUJ-200 desktop ${theme}: settings name the workspace, through rename and switch`, async ({ page, context }) => {
    await page.emulateMedia({ colorScheme: theme });
    const { first, second } = await seed(context);
    await page.goto(`${second}/settings/appearance`);
    await expect(navIdentity(page)).toHaveAttribute("title", LONG);
    await expect(navIdentity(page)).toContainText("🚀");
    await expect(pageIdentity(page)).toHaveCount(0);
    const cut = await navIdentity(page).locator(".workspace-identity__name").evaluate((el) => el.scrollWidth > el.clientWidth);
    expect(cut, "the long name is truncated in the nav").toBe(true);
    await shot(page, `desktop-${theme}-nav`);

    const dialog = page.getByRole("dialog");
    for (const entry of PAGES) {
      await dialog.getByRole("link", { name: entry.title, exact: true }).click();
      await expectPage(page, entry.title, LONG);
      await loaded(page);
      await shot(page, `desktop-${theme}-${entry.id}`);
    }

    await dialog.getByRole("link", { name: "General", exact: true }).click();
    await dialog.getByLabel("Name").fill("Renamed Studio");
    await dialog.getByRole("button", { name: "Save", exact: false }).click();
    await expect(navIdentity(page)).toHaveAttribute("title", "Renamed Studio");
    await expect(pageIdentity(page)).toContainText("Renamed Studio");

    await dialog.getByRole("button", { name: "Close settings" }).click();
    await page.locator(".sb-switcher").click();
    await page.locator(`.account-switcher__ws[href="${first}"]`).click();
    await expect(page).toHaveURL(new RegExp(`${first}($|/)`));
    await page.locator(".sidebar").getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("dialog").getByRole("link", { name: "Members", exact: true }).click();
    await expect(navIdentity(page)).toContainText("Identity Tester");
    await expect(pageIdentity(page)).toContainText("Identity Tester");
    await expect(page.getByRole("dialog")).not.toContainText("Renamed Studio");
  });

  test.describe(`CUJ-200 390px ${theme}`, () => {
    test.use(iphone14);

    test(`mobile ${theme}: list and pages name the workspace, through rename and switch`, async ({ page, context }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: theme });
      const { first, second } = await seed(context);
      await page.goto(`${second}/settings`);
      await expect(navIdentity(page)).toHaveAttribute("title", LONG);
      await expect(page.getByRole("group", { name: `Workspace: ${LONG}` })).toBeVisible();
      await shot(page, `mobile-${theme}-list`);

      for (const entry of PAGES) {
        await page.locator(".settings__row").filter({ hasText: entry.title }).tap();
        await expectPage(page, entry.title, LONG);
        await loaded(page);
        await shot(page, `mobile-${theme}-${entry.id}`);
        await page.getByRole("button", { name: "Back to settings" }).tap();
      }

      await page.locator(".settings__row").filter({ hasText: "General" }).tap();
      await page.getByLabel("Name").fill("Renamed Studio");
      await page.getByRole("button", { name: "Save", exact: false }).tap();
      await expect(pageIdentity(page)).toContainText("Renamed Studio");
      await page.getByRole("button", { name: "Back to settings" }).tap();
      await expect(navIdentity(page)).toHaveAttribute("title", "Renamed Studio");

      await page.getByRole("button", { name: "Close settings" }).tap();
      await openDrawer(page);
      await page.locator(".sidebar .sb-switcher").tap();
      await page.locator(`.account-switcher__ws[href="${first}"]`).tap();
      await expect(page).toHaveURL(new RegExp(`${first}($|/)`));
      await openDrawer(page);
      await page.locator(".sidebar").getByRole("link", { name: "Settings", exact: true }).tap();
      await expect(navIdentity(page)).toContainText("Identity Tester");
      await expect(page.locator(".settings-sheet")).not.toContainText("Renamed Studio");
    });
  });
}

test("CUJ-200 a rename and icon change made in another tab show without a reload", async ({ page, context }) => {
  const { second } = await seed(context);
  await page.goto(`${second}/settings/appearance`);
  await expect(navIdentity(page)).toHaveAttribute("title", LONG);
  const other = await context.newPage();
  await other.goto(`${second}/settings/workspace`);
  const dialog = other.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Renamed Elsewhere");
  await dialog.getByRole("button", { name: "Save", exact: false }).click();
  await expect(navIdentity(other)).toHaveAttribute("title", "Renamed Elsewhere");

  await expect(navIdentity(page)).toHaveAttribute("title", "Renamed Elsewhere");
  await expect(page.locator(".sb-switcher .ws-name")).toHaveText("Renamed Elsewhere");
});
