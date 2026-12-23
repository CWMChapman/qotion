import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

interface Seed {
  base: string;
}

function headers(user: SignedIn): Record<string, string> {
  return {
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
  };
}

async function seed(page: Page, context: BrowserContext, titles: string[]): Promise<Seed> {
  await page.setViewportSize({ width: 1300, height: 850 });
  const user = await signIn(context, { email: uniqueEmail("cuj63"), name: "Palette Tester" });
  const ws = await context.request.get(`/api/v1/workspaces/${user.workspaceId}`, { headers: headers(user) });
  const teamId = ((await ws.json()) as { teams: { id: string }[] }).teams[0]?.id;
  for (const title of titles) {
    const res = await context.request.post(`/api/v1/workspaces/${user.workspaceId}/pages`, {
      headers: headers(user),
      data: { teamId, parentPageId: null, afterId: null, title },
    });
    expect(res.ok()).toBe(true);
  }
  return { base: `/u/${user.accountIndex}/w/${user.slug}` };
}

const palette = (page: Page) => page.getByRole("dialog", { name: "Search" });
const input = (page: Page) => palette(page).getByRole("combobox", { name: "Search" });
const options = (page: Page) => palette(page).getByRole("option");
const title = (page: Page) => page.getByRole("textbox", { name: "Page title" });

async function openPalette(page: Page): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await expect(input(page)).toBeFocused();
}

async function openFromSidebar(page: Page, name: string): Promise<void> {
  await page.locator(".sidebar").getByRole("link", { name, exact: true }).click();
  await expect(title(page)).toHaveValue(name);
}

test.describe("CUJ-63 search palette keys and stale results", () => {
  test("Load more keeps the keyboard, and stale results cannot be opened", async ({ page, context }) => {
    test.setTimeout(90_000);
    const seeded = await seed(page, context, Array.from({ length: 24 }, (_, i) => `Roadmap ${i + 1}`));
    await page.goto(seeded.base);
    await expect(page.locator(".sidebar").getByRole("link", { name: "Roadmap 1", exact: true })).toBeVisible();

    await openPalette(page);
    const row = palette(page).locator(".search-modal__input");
    expect((await row.boundingBox())?.height).toBe(52);
    await input(page).fill("roadmap");
    await expect(options(page)).toHaveCount(20);
    expect((await row.boundingBox())?.height).toBe(52);

    await page.keyboard.press("Tab");
    await expect(palette(page).getByRole("button", { name: "Title only" })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(input(page)).toBeFocused();

    await palette(page).getByRole("button", { name: "Load more" }).click();
    await expect(options(page)).toHaveCount(24);
    await expect(input(page)).toBeFocused();
    // Rows that slid under the resting pointer took the highlight; move it off before using the keys.
    await page.mouse.move(5, 5);
    const selected = () =>
      options(page).evaluateAll((rows) => rows.findIndex((r) => r.getAttribute("aria-selected") === "true"));
    const before = await selected();
    await page.keyboard.press("ArrowDown");
    await expect.poll(selected).toBe(before + 1);

    await page.route("**/search?**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await route.continue();
    });
    const url = page.url();
    await input(page).fill("zzqqxx");
    await page.keyboard.press("Enter");
    await expect(palette(page).getByRole("listbox", { name: "Results" })).toHaveAttribute("aria-busy", "true");
    await expect(palette(page).getByText("Searching…")).toBeVisible();
    await expect(palette(page).getByText("No results")).toBeVisible();
    expect(page.url()).toBe(url);
    await page.keyboard.press("Escape");
    await expect(palette(page)).toHaveCount(0);
  });

  test("reopens fresh, closes on Back and forgets trashed recents", async ({ page, context }) => {
    test.setTimeout(90_000);
    const names = ["Zebrafish", ...Array.from({ length: 17 }, (_, i) => `Filler ${i + 1}`)];
    const seeded = await seed(page, context, names);
    await page.goto(seeded.base);
    // Visited in app, last first, so Zebrafish ends up open.
    for (const name of [...names].reverse()) await openFromSidebar(page, name);

    await openPalette(page);
    await input(page).fill("zebrafish");
    await page.keyboard.press("Escape");
    await openPalette(page);
    await page.keyboard.type("Content");
    await expect(input(page)).toHaveValue("Content");

    await input(page).fill("");
    await expect(options(page).first()).toBeVisible();
    for (let i = 0; i < 15; i += 1) await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Escape");
    await openPalette(page);
    await expect(options(page).first()).toHaveAttribute("aria-selected", "true");
    await expect(options(page).first()).toBeInViewport();
    await page.keyboard.press("Escape");

    // The open page is Zebrafish: trash it, and it leaves Recent.
    await page.getByRole("button", { name: "Page actions" }).click();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    await expect(page.locator(".sidebar").getByRole("link", { name: "Zebrafish" })).toHaveCount(0);
    await openPalette(page);
    await expect(options(page).filter({ hasText: "Filler 1" }).first()).toBeVisible();
    await expect(options(page).filter({ hasText: "Zebrafish" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    await openFromSidebar(page, "Filler 2");
    await openFromSidebar(page, "Filler 3");
    await openPalette(page);
    await page.goBack();
    await expect(palette(page)).toHaveCount(0);
  });
});
