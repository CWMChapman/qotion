// CUJ-144 Trash screen: substring search, focus after actions, tab title and empty-state alignment.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;

/** Signs in, trashes one page per title, and opens the Trash screen. */
async function openTrashWith(page: Page, titles: string[]): Promise<void> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj144"), name: "Trash Keys" });
  const api = `/api/v1/workspaces/${user.workspaceId}`;
  const headers = () => ({
    Origin: origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  });
  const ws = await page.request.get(api, { headers: headers() });
  const teamId = ((await ws.json()) as { teams: { id: string }[] }).teams[0]?.id;
  for (const title of titles) {
    const created = await page.request.post(`${api}/pages`, {
      headers: headers(),
      data: { teamId, parentPageId: null, afterId: null, title },
    });
    expect(created.ok()).toBe(true);
    const id = ((await created.json()) as { page: { id: string } }).page.id;
    expect((await page.request.post(`${api}/pages/${id}/trash`, { headers: headers(), data: {} })).ok()).toBe(true);
  }
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}/trash`);
}

const rows = (page: Page) => page.locator(".trash-panel__row");
const search = (page: Page) => page.getByRole("searchbox", { name: "Search trash" });

test.describe("CUJ-144 trash screen", () => {
  test("names the tab and finds a title by an infix", async ({ page }) => {
    await openTrashWith(page, ["会議メモ東京", "Other"]);
    await expect(rows(page)).toHaveCount(2);
    expect(await page.title()).toBe("Trash");
    await search(page).click();
    await search(page).pressSequentially("東京");
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText("会議メモ東京");
  });

  test("keeps focus in the list after Restore and Delete forever", async ({ page }) => {
    await openTrashWith(page, ["Alpha", "Bravo", "Charlie"]);
    await expect(rows(page)).toHaveCount(3);
    const titles = await page.locator(".trash-panel__title").allTextContents();
    const restoreOf = (title: string | undefined) => page.getByRole("button", { name: `Restore ${title}` });

    await search(page).click();
    // Search field, then the first row's link, Restore.
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(restoreOf(titles[0])).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(rows(page)).toHaveCount(2);
    await expect(restoreOf(titles[1])).toBeFocused();

    // The rows just shifted, so clicks are ignored for SHIFT_LOCK_MS.
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: `Delete forever ${titles[2]}` }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete forever" }).click();
    await expect(rows(page)).toHaveCount(1);
    await expect(restoreOf(titles[1])).toBeFocused();

    await page.waitForTimeout(500);
    await page.keyboard.press("Enter");
    await expect(rows(page)).toHaveCount(0);
    await expect(search(page)).toBeFocused();
  });

  test("aligns the empty state with the search field", async ({ page }) => {
    await openTrashWith(page, []);
    const empty = page.getByText("Trash is empty.");
    await expect(empty).toBeVisible();
    const textLeft = await empty.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().x;
    });
    const field = await page.locator(".trash-panel__search").boundingBox();
    expect(Math.abs(textLeft - field!.x)).toBeLessThanOrEqual(1);
  });
});
