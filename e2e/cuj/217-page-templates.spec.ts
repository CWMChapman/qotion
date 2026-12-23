// CUJ-217: starting a page from a template: from the sidebar with Undo, and in place of a blank page;
// and the guide that has an AI app copy a page from Notion.
import { expect as baseExpect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { openDrawer, pixel7 } from "../helpers/mobile.ts";

const expect = baseExpect.configure({ timeout: 20_000 });

async function openHome(page: Page): Promise<string> {
  const user = await signIn(page.context(), { email: uniqueEmail("templates"), name: "Ada" });
  const home = `/u/${user.accountIndex}/w/${user.slug}`;
  await page.goto(home);
  return home;
}

const title = (page: Page) => page.getByLabel("Page title");
const useTemplate = (page: Page) => page.getByRole("button", { name: "Use template" });
const NOTION_ID = "0123456789abcdef0123456789abcdef";
const pageId = (page: Page): string => new URL(page.url()).pathname.split("/p/")[1] ?? "";

test.describe("CUJ-217 desktop", () => {
  test("sidebar: preview, use, a working database, one Undo", async ({ page }) => {
    const home = await openHome(page);
    await page.getByRole("button", { name: "Templates", exact: true }).click();
    const gallery = page.getByRole("dialog", { name: "Templates" });
    await gallery.getByRole("button", { name: "Habit tracker" }).click();
    await expect(gallery.getByRole("region", { name: "Preview of Habit tracker" }).getByRole("table").first()).toBeVisible();
    await useTemplate(page).click();

    await expect(gallery).toBeHidden();
    await expect(title(page)).toHaveValue("Habit tracker");
    await expect(page.locator(".page-body").getByText("Off to a good start").first()).toBeVisible();
    await expect(page.locator(".sidebar").getByText("Habit tracker").first()).toBeVisible();

    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page).toHaveURL(new RegExp(`${home}$`));
    await expect(page.locator(".sidebar").getByText("Habit tracker")).toHaveCount(0);
  });

  test("blank page: the template takes its place, Undo brings it back; the button leaves with the first letter", async ({ page }) => {
    await openHome(page);
    await page.getByRole("button", { name: "New page" }).first().click();
    await expect(title(page)).toBeFocused();
    const start = page.getByRole("button", { name: "Start from a template" });
    await expect(start).toBeVisible();
    const blank = pageId(page);

    await start.click();
    await page.getByRole("dialog", { name: "Templates" }).getByRole("button", { name: "Notes hub" }).click();
    await expect(page.getByText("Replaces this blank page")).toBeVisible();
    await useTemplate(page).click();
    await expect(title(page)).toHaveValue("Notes hub");
    await expect(page.locator(".sidebar").getByText("Untitled")).toHaveCount(0);

    await page.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => pageId(page)).toBe(blank);
    await expect(start).toBeVisible();
    await page.locator(".page-body .bn-editor").click();
    await page.keyboard.type("a");
    await expect(start).toBeHidden();
  });

  test("keyboard only: open, choose and use; Escape closes", async ({ page }) => {
    await openHome(page);
    const item = page.getByRole("button", { name: "Templates", exact: true });
    await item.focus();
    await page.keyboard.press("Enter");
    const gallery = page.getByRole("dialog", { name: "Templates" });
    await expect(gallery.getByRole("region")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(gallery).toBeHidden();
    await expect(item).toBeFocused();
    await page.keyboard.press("Enter");
    await gallery.getByRole("button", { name: "Content calendar" }).focus();
    await page.keyboard.press("Enter");
    await useTemplate(page).focus();
    await page.keyboard.press("Enter");
    await expect(title(page)).toHaveValue("Content calendar");
  });

  test("import from Notion: a pasted link gives the message for the AI app", async ({ page }) => {
    const home = await openHome(page);
    await page.getByRole("button", { name: "Templates", exact: true }).click();
    const gallery = page.getByRole("dialog", { name: "Templates" });
    await gallery.getByRole("button", { name: "Import from Notion" }).click();
    await expect(gallery.getByRole("link", { name: "Settings → Connections" })).toHaveAttribute("href", `${home}/settings/connections`);

    const link = gallery.getByLabel("Paste the link to your Notion page");
    await link.fill("https://someone.notion.site/Plan-" + NOTION_ID);
    await expect(gallery.getByText("This is a public page.")).toBeVisible();
    await link.fill(`https://www.notion.so/team/Plan-${NOTION_ID}?pvs=4`);
    await expect(gallery.getByText(`From: https://www.notion.so/${NOTION_ID}`)).toBeVisible();

    await gallery.getByRole("button", { name: "Habit tracker" }).click();
    await expect(useTemplate(page)).toBeVisible();
  });
});

test.describe("CUJ-217 phone", () => {
  test.use(pixel7);

  test("list, preview, Back to the list, use", async ({ page }) => {
    await openHome(page);
    await openDrawer(page);
    await page.getByRole("button", { name: "Templates", exact: true }).tap();
    const sheet = page.getByRole("dialog", { name: "Templates" });
    await sheet.getByRole("button", { name: /Project & task tracker/ }).tap();
    await expect(useTemplate(page)).toBeVisible();
    await page.goBack();
    await expect(useTemplate(page)).toBeHidden();
    await sheet.getByRole("button", { name: /Project & task tracker/ }).tap();
    await useTemplate(page).tap();
    await expect(title(page)).toHaveValue("Project & task tracker");
    await expect(sheet).toBeHidden();
  });

  test("import from Notion: opens over the list, Back returns to it", async ({ page }) => {
    await openHome(page);
    await openDrawer(page);
    await page.getByRole("button", { name: "Templates", exact: true }).tap();
    const sheet = page.getByRole("dialog", { name: "Templates" });
    await sheet.getByRole("button", { name: "Import from Notion" }).tap();
    const link = page.getByLabel("Paste the link to your Notion page");
    await link.fill(`https://www.notion.so/${NOTION_ID}`);
    await expect(page.getByText(`From: https://www.notion.so/${NOTION_ID}`)).toBeVisible();
    await page.goBack();
    await expect(link).toBeHidden();
    await expect(sheet.getByRole("button", { name: /Habit tracker/ })).toBeVisible();
  });

  test("Back from a page that replaced a blank one does not open the blank one", async ({ page }) => {
    const home = await openHome(page);
    await page.getByRole("button", { name: "New page" }).first().tap();
    await expect(title(page)).toBeVisible();
    await page.getByRole("button", { name: "Start from a template" }).tap();
    await page.getByRole("dialog", { name: "Templates" }).getByRole("button", { name: /Notes hub/ }).tap();
    await useTemplate(page).tap();
    await expect(title(page)).toHaveValue("Notes hub");
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${home}$`));
  });
});
