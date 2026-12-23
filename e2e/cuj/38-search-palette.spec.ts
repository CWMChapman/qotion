import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

async function openWorkspace(page: Page, context: BrowserContext): Promise<{ user: SignedIn; calendarId: string }> {
  await page.setViewportSize({ width: 1300, height: 850 });
  const user = await signIn(context, { email: uniqueEmail("cuj38"), name: "Search Tester" });
  const res = await page.request.post("/api/test/import", {
    headers: {
      Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
      "X-TN-Account": String(user.accountIndex),
      "X-TN-User": user.userId,
    },
    data: { workspaceSlug: user.slug },
  });
  expect(res.status()).toBe(200);
  const { collectionPageId } = (await res.json()) as { collectionPageId: string };
  return { user, calendarId: collectionPageId };
}

const palette = (page: Page) => page.getByRole("dialog", { name: "Search" });
const input = (page: Page) => palette(page).getByRole("combobox", { name: "Search" });

test.describe("CUJ-38 search palette", () => {
  test("lists direct visits, returns focus, keeps Enter on results and shows locations", async ({ page, context }) => {
    test.setTimeout(90_000);
    const { user, calendarId } = await openWorkspace(page, context);
    const base = `/u/${user.accountIndex}/w/${user.slug}`;

    await page.goto(`${base}`);
    await page.getByRole("button", { name: "New page" }).first().click();
    const title = page.getByRole("textbox", { name: "Page title" });
    await title.fill("Palette Notes");
    await expect(page.locator(".sidebar").getByRole("link", { name: "Palette Notes" })).toBeVisible();
    const noteUrl = page.url();

    // A fresh load of the URL, then straight to the palette: the page is under Recent, renamed title and all.
    await page.goto(noteUrl);
    await expect(title).toHaveValue("Palette Notes");
    await title.click();
    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette(page).getByText("Recent", { exact: true })).toBeVisible();
    await expect(palette(page).getByText("Today", { exact: true })).toBeVisible();
    await expect(palette(page).getByRole("option", { name: /Palette Notes/ }).locator(".search-hit__parent")).toHaveText("Private");
    await expect(palette(page).getByText("↵ Open · ⌘↵ Open in new tab")).toBeVisible();
    await expect(input(page)).toHaveAttribute("maxlength", "200");
    await page.keyboard.press("Escape");
    await expect(palette(page)).toHaveCount(0);
    await expect(title).toBeFocused();

    // Filter chips hand focus back, so the arrows and Enter still drive the results.
    await page.keyboard.press("ControlOrMeta+k");
    await input(page).fill("content");
    const calendar = palette(page).getByRole("option", { name: /Event Planner/ }).first();
    await expect(calendar).toBeVisible();
    await expect(calendar.locator(".search-hit__parent")).toBeVisible();
    await expect(calendar.locator(".search-hit__icon")).toHaveAttribute("data-icon", "database");

    await palette(page).getByRole("button", { name: /^Sort:/ }).click();
    await page.getByRole("menuitem", { name: "Last edited" }).click();
    await expect(input(page)).toBeFocused();
    await palette(page).getByRole("button", { name: /^Kind:/ }).click();
    await page.keyboard.press("Escape");
    await expect(palette(page)).toBeVisible();
    await expect(input(page)).toBeFocused();
    // Closing a menu from its own chip hands focus back too.
    const kind = palette(page).getByRole("button", { name: /^Kind:/ });
    await kind.click();
    await expect(kind).toHaveAttribute("aria-expanded", "true");
    await kind.click();
    await expect(kind).toHaveAttribute("aria-expanded", "false");
    await expect(input(page)).toBeFocused();

    // Old hits stay on screen while the filtered search runs, so wait for its answer before using the keys.
    const filtered = page.waitForResponse((r) => r.url().includes("titleOnly=true"));
    await palette(page).getByRole("button", { name: "Title only" }).click();
    await expect(input(page)).toBeFocused();
    await (await filtered).finished();
    await expect(palette(page).getByRole("option")).toHaveCount(1);
    await expect(calendar).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/p/[^/]*${calendarId}`));
    await expect(palette(page)).toHaveCount(0);

    // The database is listed as one, and a recent follows a rename.
    await page.goto(`${base}/p/${calendarId}`);
    await expect(page.getByRole("tab").first()).toBeVisible();
    await page.goto(noteUrl);
    await title.fill("Palette Renamed");
    await expect(page.locator(".sidebar").getByRole("link", { name: "Palette Renamed" })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette(page).getByRole("option", { name: /Palette Renamed/ })).toBeVisible();
    await expect(
      palette(page).getByRole("option", { name: /Event Planner/ }).locator(".search-hit__icon"),
    ).toHaveAttribute("data-icon", "database");
  });
});
