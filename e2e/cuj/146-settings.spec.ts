import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

async function setup(page: Page): Promise<string> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj146"), name: "Settings Tester" });
  return `/u/${user.accountIndex}/w/${user.slug}`;
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Settings sections" });
const save = (page: Page) => page.getByRole("button", { name: "Save", exact: true });

test.describe("CUJ-146 settings", () => {
  test("grouped nav, tab title, one header and input width", async ({ page }) => {
    const base = await setup(page);
    await page.goto(`${base}/settings/account`);
    await expect(page).toHaveTitle("Settings");
    await expect(page.locator(".settings__group-label")).toHaveText(["Account", /^S\s*Settings Tester's workspace$/, "Integrations"]);
    // The Workspace group is headed by the workspace's icon and name.
    await expect(page.getByRole("group", { name: "Workspace: Settings Tester's workspace" })).toBeVisible();
    await expect(page.locator(".settings__group-label [title]")).toHaveAttribute("title", "Settings Tester's workspace");
    await expect(nav(page).getByRole("link")).toHaveText([
      /Settings Tester$/,
      "Appearance",
      "Notifications",
      "General",
      "Members",
      "Teamspaces",
      "Connections",
      "API tokens",
    ]);
    await expect(page.locator(".my-account__email")).toBeVisible();

    const measure = async (inputName: string) => ({
      font: await page.locator(".settings-section__title").evaluate((el) => getComputedStyle(el).fontSize),
      width: (await page.getByRole("textbox", { name: inputName }).boundingBox())?.width,
    });
    const account = await measure("Preferred name");
    await nav(page).getByRole("link", { name: "General", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Name" })).toBeVisible();
    expect(await measure("Name")).toEqual(account);
    expect(account).toEqual({ font: "26px", width: 240 });
  });

  test("a second tab's notification choice sticks after the first tab saved", async ({ page, context }) => {
    const base = await setup(page);
    const other = await context.newPage();
    const push = (p: Page) => p.getByRole("combobox", { name: "Push notifications" });
    const digest = (p: Page) => p.getByRole("switch", { name: "Daily digest" });
    await page.goto(`${base}/settings/notifications`);
    await other.goto(`${base}/settings/notifications`);
    await expect(push(other)).toBeVisible();

    const first = page.waitForResponse((r) => r.request().method() === "PUT" && r.ok());
    await digest(page).click();
    await first;

    const second = other.waitForResponse((r) => r.request().method() === "PUT" && r.ok());
    await push(other).selectOption("off");
    await second;
    await other.reload();
    await expect(push(other)).toHaveValue("off");
    await expect(digest(other)).toBeChecked();
  });

  test("an icon picked in a stale tab keeps the other tab's rename", async ({ page, context }) => {
    const base = await setup(page);
    const other = await context.newPage();
    await page.goto(`${base}/settings/workspace`);
    await other.goto(`${base}/settings/workspace`);
    const name = (p: Page) => p.getByRole("textbox", { name: "Name" });
    await expect(name(other)).not.toHaveValue("");

    await name(page).fill("Renamed in A");
    await save(page).click();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();

    await other.getByRole("button", { name: "Change workspace icon" }).click();
    await other.getByRole("searchbox", { name: "Search emoji" }).press("Enter");
    const icon = (await other.getByRole("button", { name: "Change workspace icon" }).textContent()) ?? "";
    expect(icon).not.toBe("None");
    await save(other).click();
    await expect(other.getByText("Saved", { exact: true })).toBeVisible();

    await other.reload();
    await expect(name(other)).toHaveValue("Renamed in A");
    await expect(other.getByRole("button", { name: "Change workspace icon" })).toHaveText(icon);
  });
});
