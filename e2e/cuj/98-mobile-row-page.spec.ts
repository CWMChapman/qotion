import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

/** A database with nine properties and two rows, made through the API. */
async function seed(context: BrowserContext): Promise<{ database: string; first: string }> {
  const user = await signIn(context, { email: uniqueEmail("cuj98"), name: "Row Tester" });
  const headers = () => ({
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  });
  const base = `/api/v1/workspaces/${user.workspaceId}`;
  const post = async <T>(path: string, data: object): Promise<T> => {
    const res = await context.request.post(`${base}/${path}`, { headers: headers(), data });
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()) as T;
  };
  const tree = (await (await context.request.get(`${base}/pages/tree`, { headers: headers() })).json()) as { teams: Array<{ id: string }> };
  const made = await post<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> }>("collections", {
    parent: { type: "team", teamId: tree.teams[0]?.id },
    inline: false,
    title: "Row pages",
  });
  const id = made.collection.id;
  const title = made.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  const names = ["A very long property name that wraps", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
  const existing = made.properties.length - 1;
  for (const name of names.slice(existing)) await post(`collections/${id}/properties`, { name, type: "text" });
  const rows: string[] = [];
  for (const text of ["First row", "Second row"]) {
    rows.push((await post<{ row: { id: string } }>(`collections/${id}/rows`, { props: { [title]: [{ text }] } })).row.id);
  }
  return { database: `/u/${user.accountIndex}/w/${user.slug}/p/${id}`, first: rows[0] ?? "" };
}

const peek = (page: Page): Locator => page.locator("aside.peek");

const settled = (page: Page) => peek(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));

/** Taps through the table: the title cell, or its OPEN button (hover-only) while a title tap still edits. */
async function tapOpen(page: Page, database: string): Promise<void> {
  await page.goto(database);
  const row = page.locator(".t-row.t-body").filter({ hasText: "First row" });
  await expect(row).toBeVisible({ timeout: 20_000 });
  const open = row.locator(".open-btn");
  const usable = (await open.count()) > 0 && (await open.evaluate((el) => getComputedStyle(el).display !== "none"));
  if (!usable) return row.getByText("First row").tap();
  await open.evaluate((el: HTMLElement) => Object.assign(el.style, { visibility: "visible", opacity: "1" }));
  await open.tap();
}

async function openRow(page: Page, context: BrowserContext): Promise<void> {
  const { database, first } = await seed(context);
  await page.goto(`${database}?peek=${first}`);
  await expect(peek(page).getByLabel("Row title")).toHaveValue("First row", { timeout: 20_000 });
  await settled(page);
}

const box = async (target: Locator) => (await target.boundingBox())!;

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-98 mobile row page, ${name}`, () => {
    test.use(device);

    test("RP-01: a full-screen sheet that slides in, with Back at the top left", async ({ page, context }) => {
      const { database } = await seed(context);
      // The transform on the first frame after the peek mounts; a fixed delay would race the 260ms slide.
      await page.addInitScript(() => {
        new MutationObserver((_, observer) => {
          const node = document.querySelector("aside.peek");
          if (node === null) return;
          observer.disconnect();
          requestAnimationFrame(() => (document.body.dataset["peekEntry"] = getComputedStyle(node).transform));
        }).observe(document, { childList: true, subtree: true });
      });
      await tapOpen(page, database);
      await expect(page.locator("body")).toHaveAttribute("data-peek-entry", /^matrix/);
      await expect(page.getByRole("dialog", { name: "Row peek" })).toBeVisible();
      await expect.poll(async () => (await box(peek(page))).x).toBe(0);
      const viewport = page.viewportSize()!;
      expect((await box(peek(page))).width).toBe(viewport.width);
      expect((await box(peek(page).getByLabel("Row title"))).width).toBeGreaterThanOrEqual(viewport.width - 32);
      await expect(peek(page).getByLabel("Row title")).toHaveAttribute("enterkeyhint", "next");
      const back = peek(page).getByRole("button", { name: "Back" });
      const backBox = await box(back);
      expect(backBox.width).toBeGreaterThanOrEqual(44);
      expect(backBox.height).toBeGreaterThanOrEqual(44);
      expect(backBox.x).toBeLessThan(16);
      await back.tap();
      await expect(peek(page)).toHaveCount(0);
    });

    test("RP-01: the bar names the row, before and after scrolling", async ({ page, context }) => {
      await page.setViewportSize({ width: page.viewportSize()!.width, height: 400 });
      await openRow(page, context);
      const title = peek(page).locator(".peek-bar__title");
      await expect(title).toHaveText("First row");
      await expect(title).toHaveCSS("opacity", "1");
      await peek(page).evaluate((el) => (el.scrollTop = 120));
      await expect(title).toHaveCSS("opacity", "1");
    });

    test("RP-01: with reduced motion the sheet fades in", async ({ page, context }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await openRow(page, context);
      await expect(peek(page)).toHaveCSS("animation-name", "peek-fade");
    });

    test("RP-01: Escape closes the sheet with a hardware keyboard", async ({ page, context }) => {
      await openRow(page, context);
      await page.keyboard.press("Escape");
      await expect(peek(page)).toHaveCount(0);
    });

    test("RP-02: the row actions live in the … sheet and Next steps", async ({ page, context }) => {
      const { database } = await seed(context);
      await tapOpen(page, database);
      await expect(peek(page).getByLabel("Row title")).toHaveValue("First row");
      await settled(page);
      await peek(page).getByRole("button", { name: "Row actions" }).tap();
      for (const item of ["Open in full page", "Previous", "Next", "Duplicate", "Copy link", "Move to Trash"]) {
        const row = page.getByRole("menuitem", { name: item });
        await expect(row).toBeVisible();
        expect((await box(row)).height).toBeGreaterThanOrEqual(48);
      }
      await page.getByRole("menuitem", { name: "Next" }).tap();
      await expect(peek(page).getByLabel("Row title")).toHaveValue("Second row");
    });

    test("RP-03, RP-04: 44px property rows, six shown, then the rest", async ({ page, context }) => {
      await openRow(page, context);
      const rows = peek(page).locator(".row-prop");
      await expect(rows).toHaveCount(6);
      const add = peek(page).getByRole("button", { name: "+ Add a property" });
      const addBox = await box(add);
      expect(addBox.height).toBeGreaterThanOrEqual(44);
      expect(addBox.width).toBeGreaterThanOrEqual(page.viewportSize()!.width - 32);
      const more = peek(page).getByRole("button", { name: "3 more properties" });
      expect((await box(more)).height).toBeGreaterThanOrEqual(44);
      await more.tap();
      await expect(rows).toHaveCount(9);
      for (const row of await rows.all()) expect((await box(row)).height).toBeGreaterThanOrEqual(44);
      expect(await peek(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    });

    test("RP-05: comments fold to one row and open the composer", async ({ page, context }) => {
      await openRow(page, context);
      const fold = peek(page).getByRole("button", { name: "Add a comment" });
      await expect(fold).toBeVisible();
      expect((await box(fold)).height).toBeGreaterThanOrEqual(44);
      const body = peek(page).locator(".bn-editor");
      await expect(body).toBeVisible({ timeout: 15_000 });
      const props = await box(peek(page).locator(".row-props"));
      expect((await box(peek(page).locator(".peek-body"))).y - (props.y + props.height)).toBeLessThanOrEqual(80);
      await fold.tap();
      await expect(page.getByRole("dialog", { name: "Add a comment" }).getByRole("textbox")).toBeVisible();
    });
  });
}

test.describe("CUJ-98 desktop is unchanged", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("side panel, icon toolbar, every property, open comments", async ({ page, context }) => {
    await openRow(page, context);
    await expect(page.getByRole("complementary", { name: "Row peek" })).toBeVisible();
    expect((await box(peek(page))).width).toBe(650);
    for (const name of ["Open in full page", "Switch peek mode", "Next row", "Copy link", "Favorite", "Row actions", "Close peek"]) {
      await expect(peek(page).getByRole("button", { name })).toBeVisible();
    }
    await expect(peek(page).locator(".row-prop")).toHaveCount(9);
    await expect(peek(page).getByRole("region", { name: "Discussions" })).toBeVisible();
  });
});
