import { expect, test } from "@playwright/test";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

interface Seeded extends SignedIn {
  teamId: string;
}

const headers = (user: SignedIn): Record<string, string> => ({
  Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
  "X-TN-Account": String(user.accountIndex),
  "X-TN-User": user.userId,
});

async function setup(page: Page, context: BrowserContext): Promise<Seeded> {
  await page.setViewportSize({ width: 1300, height: 850 });
  const user = await signIn(context, { email: uniqueEmail("cuj71"), name: "Sidebar Dragger" });
  const res = await context.request.get(`/api/v1/workspaces/${user.workspaceId}`, { headers: headers(user) });
  const body = (await res.json()) as { teams: Array<{ id: string }> };
  return { ...user, teamId: body.teams[0]?.id ?? "" };
}

interface Api {
  context: BrowserContext;
  user: Seeded;
}

async function post({ context, user }: Api, path: string, data: object): Promise<unknown> {
  const res = await context.request.post(`/api/v1/workspaces/${user.workspaceId}/${path}`, { headers: headers(user), data });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}

async function addPage({ context, user }: Api, title: string, parentPageId: string | null = null): Promise<string> {
  const data = { teamId: user.teamId, parentPageId, afterId: null, title };
  const body = (await post({ context, user }, "pages", data)) as { page: { id: string } };
  return body.page.id;
}

async function addDatabase({ context, user }: Api, title: string): Promise<string> {
  const data = { parent: { type: "team", teamId: user.teamId }, inline: false, title };
  const body = (await post({ context, user }, "collections", data)) as { collection: { id: string } };
  return body.collection.id;
}

// The first rows after a navigation wait on the whole app boot, slow on a busy shared dev server.
const LOADED = { timeout: 20_000 };
const home = (user: SignedIn): string => `/u/${user.accountIndex}/w/${user.slug}`;
const sidebarOf = (page: Page): Locator => page.getByRole("navigation", { name: "Sidebar" });
const rowOf = (page: Page, id: string): Locator => sidebarOf(page).locator(`.sb-row[data-page-id="${id}"]`);

function watchMoves(page: Page): string[] {
  const moves: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().endsWith("/move")) moves.push(req.url());
  });
  return moves;
}

/** Holds a drag of `source` over `target` at the given fraction of its height; the button stays down. */
async function hoverDrag(source: Locator, target: Locator, at: number): Promise<void> {
  const page = source.page();
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  if (from === null || to === null) throw new Error("drag rows are not visible");
  await page.mouse.move(from.x + 60, from.y + from.height / 2);
  await page.mouse.down();
  // Two moves: the first starts the drag, the second delivers dragover at the final point.
  await page.mouse.move(to.x + 60, to.y + to.height * at, { steps: 4 });
  await page.mouse.move(to.x + 62, to.y + to.height * at);
}

test.describe("CUJ-71 sidebar drag, Move to and rename", () => {
  // Several reloads per test; the shared dev server is slow while other specs run.
  test.slow();

  test("shows where a drop lands and refuses databases and descendants", async ({ page, context }) => {
    const user = await setup(page, context);
    const gamma = await addPage({ context, user }, "Gamma");
    const beta = await addPage({ context, user }, "Beta");
    const alpha = await addPage({ context, user }, "Alpha", beta);
    const db = await addDatabase({ context, user }, "Tracker");
    await page.goto(home(user));
    const sidebar = sidebarOf(page);
    await expect(rowOf(page, db)).toBeVisible(LOADED);
    await sidebar.getByRole("button", { name: "Expand Beta", exact: true }).click();
    const moves = watchMoves(page);

    for (const [at, zone] of [[0.1, "before"], [0.5, "inside"], [0.9, "after"]] as const) {
      await hoverDrag(rowOf(page, gamma), rowOf(page, beta), at);
      await expect(rowOf(page, beta)).toHaveClass(new RegExp(`sb-row--drop-${zone}`));
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await expect(rowOf(page, beta)).not.toHaveClass(/sb-row--drop-/);
    }
    expect(moves).toEqual([]);
    await page.reload();
    await expect(rowOf(page, db)).toBeVisible(LOADED);

    await hoverDrag(rowOf(page, gamma), rowOf(page, db), 0.5);
    await expect(rowOf(page, db)).not.toHaveClass(/sb-row--drop-/);
    await page.mouse.up();

    await hoverDrag(rowOf(page, beta), rowOf(page, alpha), 0.5);
    await expect(rowOf(page, alpha)).not.toHaveClass(/sb-row--drop-/);
    await page.mouse.up();

    await page.reload();
    // Still a root page of its teamspace, not nested under anything.
    await expect(sidebar.locator(`.sb-team-section > .sb-children > .sb-row[data-page-id="${gamma}"]`)).toBeVisible(LOADED);
    expect(moves).toEqual([]);
    await expect(sidebar.getByRole("alert")).toHaveCount(0);
  });

  test("renames with selectable text, returns focus to the row, and puts '+' before '…'", async ({ page, context }) => {
    const user = await setup(page, context);
    const long = await addPage({ context, user }, "A rather long page title to select");
    await page.goto(home(user));
    const row = rowOf(page, long);

    await row.hover();
    const plus = await row.getByRole("button", { name: /^Add sub-page/ }).boundingBox();
    const more = await row.getByRole("button", { name: /^Actions for/ }).boundingBox();
    expect(plus?.x ?? Infinity).toBeLessThan(more?.x ?? 0);

    await row.locator(".sb-text").dblclick();
    const input = row.getByLabel("Rename page");
    await expect(input).toBeFocused();
    await input.press("End");
    const box = await input.boundingBox();
    if (box === null) throw new Error("rename input is not visible");
    await page.mouse.move(box.x + box.width - 4, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 10, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    expect(await input.evaluate((el: HTMLInputElement) => (el.selectionEnd ?? 0) - (el.selectionStart ?? 0))).toBeGreaterThan(0);

    await input.press("Enter");
    await expect(row.locator(".sb-link")).toBeFocused();
    await row.locator(".sb-text").dblclick();
    await row.getByLabel("Rename page").press("Escape");
    await expect(row.locator(".sb-link")).toBeFocused();
  });

  test("Move to picks with the keyboard", async ({ page, context }) => {
    const user = await setup(page, context);
    // Each new page goes first, so the target is listed right after its teamspace.
    const other = await addPage({ context, user }, "Other");
    const mover = await addPage({ context, user }, "Mover");
    const target = await addPage({ context, user }, "Zebra target");
    await page.goto(home(user));
    const picker = page.getByRole("menu", { name: "Move to" });
    const openPicker = async (): Promise<void> => {
      await rowOf(page, mover).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Move to…" }).click();
      await expect(picker.getByRole("searchbox")).toBeFocused();
    };

    await expect(rowOf(page, other)).toBeVisible(LOADED);
    await openPicker();
    await page.keyboard.type("Zebra");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("status").filter({ hasText: "Moved to Zebra target" })).toBeVisible();
    await expect(picker).toHaveCount(0);

    await sidebarOf(page).getByRole("button", { name: "Expand Zebra target", exact: true }).click();
    await expect(rowOf(page, mover)).toBeVisible();
    await openPicker();
    // The second option is now the current parent, so one press steps over it.
    await expect(picker.getByRole("menuitem").nth(1)).toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("ArrowDown");
    const third = picker.getByRole("menuitem").nth(2);
    await expect(third).toHaveAttribute("aria-selected", "true");
    await expect(third).not.toHaveAttribute("aria-disabled", "true");
    const name = (await third.locator(".sb-text").textContent()) ?? "";
    expect(name).not.toBe("");
    const moved = page.waitForRequest((req) => req.method() === "POST" && req.url().endsWith("/move"));
    await page.keyboard.press("Enter");
    await moved;
    await expect(page.getByRole("status").filter({ hasText: `Moved to ${name}` })).toBeVisible();
    await expect(rowOf(page, target)).toBeVisible();
  });

  test("a dragged favourite never moves the page, and a tree row can be dropped onto Favorites", async ({ page, context }) => {
    const user = await setup(page, context);
    const starred = await addPage({ context, user }, "Starred");
    const plain = await addPage({ context, user }, "Plain");
    await page.goto(home(user));
    const favorites = sidebarOf(page).getByRole("region", { name: "Favorites" });
    await rowOf(page, starred).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Add to Favorites" }).click();
    const favourite = favorites.locator(`[data-favorite-id="${starred}"]`);
    await expect(favourite).toBeVisible();
    const moves = watchMoves(page);

    await favourite.dragTo(rowOf(page, plain));
    await rowOf(page, plain).dragTo(favourite);
    await expect(favorites.locator(`[data-favorite-id="${plain}"]`)).toBeVisible();
    await page.reload();
    await expect(favorites.locator("[data-favorite-id]")).toHaveCount(2, LOADED);
    await expect(favorites.locator("[data-favorite-id]").nth(1)).toHaveAttribute("data-favorite-id", plain);
    expect(moves).toEqual([]);
  });
});
