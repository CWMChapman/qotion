import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

async function openContentCalendar(page: Page, context: BrowserContext): Promise<SignedIn> {
  await page.setViewportSize({ width: 1300, height: 850 });
  const who = await signIn(context, { email: uniqueEmail("dbheader"), name: "Db Header Owner" });
  const res = await page.request.post("/api/test/import", {
    headers: {
      Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
      "X-TN-Account": String(who.accountIndex),
      "X-TN-User": who.userId,
    },
    data: { workspaceSlug: who.slug },
  });
  expect(res.status()).toBe(200);
  await page.goto(`/u/${who.accountIndex}/w/${who.slug}`);
  await page.locator("aside, .sidebar").first().getByText("Event Planner").click({ timeout: 15_000 });
  await expect(page.locator(".db-title")).toHaveValue("Event Planner", { timeout: 15_000 });
  return who;
}

test.describe("CUJ-33 full-page database header", () => {
  test("title sits near the top bar, the menu copies and trashes, the description persists", async ({ page, context }) => {
    await openContentCalendar(page, context);

    const bar = await page.locator(".topbar").boundingBox();
    const title = await page.locator(".db-title").boundingBox();
    expect(title!.y - (bar!.y + bar!.height)).toBeLessThanOrEqual(100);

    await page.getByRole("button", { name: "Page actions", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Move to…" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Add to Favorites" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Move to Trash" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".topbar").getByRole("button", { name: "Comments", exact: true })).toBeVisible();

    // DATABASE-20: the icon is the database page's own, so it also reaches the sidebar row.
    await page.locator(".db-title").hover();
    await page.getByRole("button", { name: "Add icon" }).click();
    await page.getByLabel("Icon emoji").fill("🚀");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Change database icon" })).toHaveText("🚀");
    await expect(page.locator(".sidebar")).toContainText("🚀");

    // The import brings Notion's description along. Clearing it brings "Add description" back.
    const description = page.getByLabel("Database description");
    await expect(description).toHaveValue(/^Invented sample data\./);
    const cleared = page.waitForResponse((res) => res.request().method() === "PATCH" && res.url().includes("/collections/") && res.ok());
    await description.fill("");
    await page.keyboard.press("Enter");
    await cleared;
    await expect(description).toBeHidden();

    await page.locator(".db-title").hover();
    await page.getByRole("button", { name: "Add description" }).click();
    const saved = page.waitForResponse((res) => res.request().method() === "PATCH" && res.url().includes("/collections/") && res.ok());
    await page.getByLabel("Database description").fill("Everything we publish");
    await page.keyboard.press("Enter");
    await saved;
    await page.reload();
    await expect(page.getByLabel("Database description")).toHaveValue("Everything we publish", { timeout: 15_000 });
  });

  test("a new full-page database from the slash menu takes typing in its title", async ({ page, context }) => {
    await openContentCalendar(page, context);
    await page.locator("aside, .sidebar").first().getByRole("button", { name: /new page/i }).first().click();
    await expect(page.getByLabel("Page title")).toHaveClass(/page-title/);
    const editor = page.locator('.bn-editor[contenteditable="true"]');
    await editor.click({ timeout: 15_000 });
    await page.keyboard.type("/database");
    await page.getByRole("option", { name: /Full-page database/i }).first().click();
    await expect(page.locator(".db-title")).toBeFocused({ timeout: 15_000 });
    await page.keyboard.type("DB one");
    await expect(page.locator(".db-title")).toHaveValue("DB one");
  });
});
