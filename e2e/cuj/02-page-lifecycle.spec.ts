import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { simulateInsecureOrigin } from "../helpers/insecure.ts";

// Valid 1x1 RGBA PNG.
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function modKey(): "Meta" | "Control" {
  return process.platform === "darwin" ? "Meta" : "Control";
}

async function typeBodyAndImage(page: Page, rand: string, uniqueWord: string): Promise<void> {
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible();
  await editor.click();

  await page.keyboard.type(`# Overview ${uniqueWord}`);
  await page.keyboard.press("Enter");
  await page.keyboard.type(`- Bullet ${rand}`);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type(`[] Check ${rand}`);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");

  await page.keyboard.type("/image");
  await page.getByRole("option", { name: /Image/i }).first().click();

  const fileInput = page.locator('input[type="file"]').first();
  await expect(fileInput).toBeAttached();
  await fileInput.setInputFiles({ name: "pixel.png", mimeType: "image/png", buffer: PNG_1X1 });

  const img = editor.locator('img[src*="/api/v1/files/"]').first();
  await expect(img).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(() => img.evaluate((el) => (el instanceof HTMLImageElement ? el.naturalWidth : 0)), { timeout: 15_000 })
    .toBeGreaterThan(0);
}

test.describe("CUJ-2 page lifecycle", () => {
  test("creates, edits with blocks and image, reloads, searches, trashes, and restores a page", async ({
    page,
    context,
  }) => {
    const rand = randomBytes(3).toString("hex");
    const title = `Launch plan ${rand}`;
    const uniqueWord = `zephyr${rand}`;
    // Like the tailnet preview: plain http, so no crypto.randomUUID; the sidebar button must still work.
    await simulateInsecureOrigin(context);
    const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("cuj02"), name: "CUJ2 Tester" });

    // 1. Land on workspace.
    await page.goto(`/u/${accountIndex}/w/${slug}`);
    const newPageBtn = page.getByRole("button", { name: "New page in General" });
    await expect(newPageBtn).toBeVisible();

    // 2. Sidebar "+" next to General -> new page opens; type title.
    await newPageBtn.click();
    await expect(page).toHaveURL(new RegExp(`/u/${accountIndex}/w/${slug}/p/.+`));
    const pageId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
    expect(pageId).toBeTruthy();

    const titleSaved = page.waitForResponse(
      (res) =>
        res.request().method() === "PATCH" &&
        res.url().includes(`/pages/${pageId}`) &&
        res.ok(),
    );
    const titleInput = page.getByLabel("Page title");
    await expect(titleInput).toBeVisible();
    await titleInput.fill(title);
    await titleSaved;

    // 3. Body: heading, bullet list, checklist item, upload pixel.png via /image.
    await typeBodyAndImage(page, rand, uniqueWord);

    // 4. Reload -> title, blocks and image persist.
    await page.reload();
    await expect(page.getByLabel("Page title")).toHaveValue(title);
    const editor = page.locator(".bn-editor");
    await expect(editor).toContainText(`Overview ${uniqueWord}`);
    await expect(editor).toContainText(`Bullet ${rand}`);
    await expect(editor).toContainText(`Check ${rand}`);
    const reloadedImg = editor.locator('img[src*="/api/v1/files/"]').first();
    await expect(reloadedImg).toBeVisible({ timeout: 15_000 });
    await expect
      .poll(() => reloadedImg.evaluate((el) => (el instanceof HTMLImageElement ? el.naturalWidth : 0)), {
        timeout: 15_000,
      })
      .toBeGreaterThan(0);

    // 5. Cmd/Ctrl+K -> type unique body word -> hit shows page with highlighted snippet -> Enter opens it.
    await page.goto(`/u/${accountIndex}/w/${slug}`);
    // Wait for the app shell (sidebar Search trigger) so the global Ctrl/Cmd+K handler is mounted.
    await expect(page.getByRole("button", { name: /^Search/ }).first()).toBeVisible();
    await page.keyboard.press(`${modKey()}+k`);
    const searchInput = page.getByRole("combobox", { name: "Search" });
    await expect(searchInput).toBeVisible();

    // Type once, then poll the hits. Re-run the query with a keystroke (not a clear) so the results of the
    // previous response stay visible until the next one; the body may still be indexing when we first ask.
    await searchInput.fill(uniqueWord);
    const marks = page.locator(".search-hit__mark");
    await expect
      .poll(
        async () => {
          if ((await marks.count()) > 0) return true;
          await searchInput.press("Backspace");
          await searchInput.pressSequentially(uniqueWord.slice(-1));
          return false;
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    const hit = page.locator(".search-hit", { hasText: title }).first();
    await expect(hit).toBeVisible();
    await expect(hit.locator(".search-hit__mark")).toContainText(uniqueWord, { ignoreCase: true });
    await searchInput.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/u/${accountIndex}/w/${slug}/p/${pageId}$`));

    // 6. Page menu -> Move to Trash -> sidebar no longer lists it.
    await page.getByRole("button", { name: "Page actions" }).click();
    await page.getByRole("menuitem", { name: /Move to Trash/i }).click();
    await expect(page.getByRole("region", { name: "Trashed page notice" })).toBeVisible();
    const sidebar = page.locator("aside, .sidebar").first();
    await expect(sidebar.getByText(title)).toHaveCount(0);

    // 7. Sidebar Trash -> search title -> Restore -> page back under "General" in original position.
    await page.getByRole("link", { name: "Trash" }).click();
    await expect(page).toHaveURL(new RegExp(`/u/${accountIndex}/w/${slug}/trash$`));
    await page.getByRole("searchbox", { name: "Search trash" }).fill(title);
    // Scoped to the panel: the "Moved “<title>” to Trash" toast (TRASH-11) names the page too.
    await expect(page.locator(".trash-panel").getByText(title)).toBeVisible();
    await page.getByRole("button", { name: `Restore ${title}` }).click();

    await expect(sidebar.getByText(title)).toBeVisible();
  });
});
