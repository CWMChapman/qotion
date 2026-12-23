import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

async function setup(page: Page, context: BrowserContext): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  const user = await signIn(context, { email: uniqueEmail("cuj143"), name: "Sidebar Inputs" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
}

const section = (page: Page) => page.locator(".sb-team-section", { hasText: "General" });
const treeRow = (page: Page, title: string) => section(page).locator(".sb-page", { hasText: title });

async function createPage(page: Page, title: string): Promise<void> {
  const before = page.url();
  await section(page).locator(".sb-team").hover();
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  await expect.poll(() => page.url()).not.toBe(before);
  const saved = page.waitForResponse((res) => res.request().method() === "PATCH" && res.url().includes("/pages/") && res.ok());
  await page.getByLabel("Page title").fill(title);
  await saved;
}

async function openRowMenu(page: Page, title: string, item: string): Promise<void> {
  await treeRow(page, title).hover();
  await page.getByRole("button", { name: `Actions for ${title}`, exact: true }).first().click();
  await page.getByRole("menuitem", { name: item }).click();
}

test.describe("CUJ-143 sidebar inputs", () => {
  test("dropping a favourite where it already is sends nothing", async ({ page, context }) => {
    await setup(page, context);
    for (const title of ["Alpha", "Beta"]) {
      await createPage(page, title);
      const added = page.waitForResponse((res) => res.request().method() !== "GET" && res.url().includes("/favorites") && res.ok());
      await openRowMenu(page, title, "Add to Favorites");
      await added;
    }
    const favorites = page.getByRole("region", { name: "Favorites" });
    const alpha = favorites.locator(".sb-page", { hasText: "Alpha" });
    const beta = favorites.locator(".sb-page", { hasText: "Beta" });
    const writes: string[] = [];
    page.on("request", (req) => {
      if (req.method() !== "GET" && req.url().includes("/favorites")) writes.push(req.method());
    });
    await alpha.dragTo(beta, { targetPosition: { x: 60, y: 2 } });
    // A real reorder afterwards must be the only request.
    const reordered = page.waitForResponse((res) => res.request().method() !== "GET" && res.url().includes("/favorites") && res.ok());
    await beta.dragTo(alpha, { targetPosition: { x: 60, y: 2 } });
    await reordered;
    expect(writes).toHaveLength(1);
    await expect(page.getByText("Validation failed")).toHaveCount(0);
  });

  test("rename keeps an IME Enter, caps the title, and Move to has no 'Team root'", async ({ page, context }) => {
    await setup(page, context);
    await createPage(page, "Gamma");

    await openRowMenu(page, "Gamma", "Rename");
    const input = page.getByRole("textbox", { name: "Rename page" });
    await input.fill("Delta");
    await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await expect(input).toBeFocused();
    await input.press("Enter");
    await expect(input).toBeHidden();
    await expect(treeRow(page, "Delta")).toBeVisible();

    await openRowMenu(page, "Delta", "Rename");
    await input.fill("");
    await page.keyboard.insertText("x".repeat(2_500));
    await expect.poll(async () => (await input.inputValue()).length).toBe(2_000);
    const saved = page.waitForResponse((res) => res.request().method() === "PATCH" && res.url().includes("/pages/"));
    await input.press("Enter");
    expect((await saved).ok()).toBe(true);

    await page.getByRole("button", { name: "Page actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Move to…" }).click();
    const dialog = page.getByRole("dialog", { name: "Move page to" });
    await expect(dialog.getByRole("option", { name: "General", exact: true })).toBeVisible();
    await expect(dialog).not.toContainText("Team root");
  });

  test("a long teamspace name uses the row while its buttons are hidden", async ({ page, context }) => {
    await setup(page, context);
    const name = "Product design and research guild";
    await page.locator(".sb-teamspaces-header").hover();
    await page.getByRole("button", { name: "New team", exact: true }).click();
    await page.getByLabel("Name").fill(name);
    await page.getByRole("button", { name: "Create", exact: true }).click();
    const row = page.locator(".sb-team", { hasText: name });
    await expect(row).toBeVisible();
    await page.mouse.move(900, 400);
    await page.getByRole("main").click({ position: { x: 5, y: 5 } });
    await expect.poll(async () => (await row.locator(".sb-text").boundingBox())?.width).toBeGreaterThanOrEqual(160);
    expect((await row.boundingBox())?.width).toBe(224);

    await row.hover();
    await page.getByRole("button", { name: `New page in ${name}`, exact: true }).click();
    await expect(page).toHaveURL(/\/p\/[^/]+$/);
  });
});
