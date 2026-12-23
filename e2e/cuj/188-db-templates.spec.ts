// Database templates on desktop: the "New" split button, its menu, defaults and the template page.
import { randomUUID } from "node:crypto";
import { type APIRequestContext, type Browser, type BrowserContext, type Page, expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";

const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
const tools = (page: Page) => page.locator(".view-tools");
const caret = (page: Page) => tools(page).getByRole("button", { name: "New page options" });
const newButton = (page: Page) => tools(page).getByRole("button", { name: "New", exact: true });
const menu = (page: Page) => page.locator(".tpl-menu");
const entry = (page: Page, name: string) => menu(page).locator(".tpl-row__pick").filter({ hasText: name });
const rows = (page: Page) => page.locator(".t-row.t-body");
const peek = (page: Page) => page.getByRole("complementary", { name: "Row peek" });
const view = (page: Page, name: string) => page.getByRole("tab", { name });

interface Seeded {
  url: string;
  email: string;
  slug: string;
  base: string;
  headers: () => Record<string, string>;
}

/** A full-page database with Priority and a second table view, made over the API. */
async function seed(context: BrowserContext, page: Page): Promise<Seeded> {
  const email = uniqueEmail("cuj188");
  const user = await signIn(context, { email, name: "Template Owner" });
  const headers = () => ({ Origin: origin, "X-TN-Account": String(user.accountIndex), "X-TN-User": user.userId, "X-TN-Mutation-Id": randomUUID() });
  const post = async <T>(request: APIRequestContext, path: string, data: object): Promise<T> => {
    const res = await request.post(path, { headers: headers(), data });
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()) as T;
  };
  const { workspace } = await post<{ workspace: { id: string; slug: string } }>(context.request, "/api/v1/workspaces", { name: "Templates" });
  const base = `/api/v1/workspaces/${workspace.id}`;
  const tree = (await (await context.request.get(`${base}/pages/tree`, { headers: headers() })).json()) as { teams: Array<{ id: string }> };
  const made = await post<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> }>(context.request, `${base}/collections`, {
    parent: { type: "team", teamId: tree.teams[0]?.id },
    inline: false,
    title: "Tracker",
  });
  const id = made.collection.id;
  const titleId = made.properties.find((p) => p.def.type === "title")?.def.id;
  const { property } = await post<{ property: { def: { id: string } } }>(context.request, `${base}/collections/${id}/properties`, {
    name: "Priority",
    type: "select",
    config: { options: [{ id: randomUUID(), name: "P1", color: "red" }] },
  });
  for (const name of ["Main", "Second"]) {
    await post(context.request, `${base}/collections/${id}/views`, { name, type: "table", config: { visible: [titleId, property.def.id] } });
  }
  const url = `/u/${user.accountIndex}/w/${workspace.slug}/p/${id}`;
  await page.goto(url);
  await view(page, "Main").click({ timeout: 20_000 });
  await expect(newButton(page)).toBeVisible();
  return { url, email, slug: workspace.slug, base, headers };
}

/** Runs `action` and waits for the write it causes. */
async function written(page: Page, path: RegExp, action: () => Promise<unknown>): Promise<void> {
  const saved = page.waitForResponse((r) => r.request().method() !== "GET" && path.test(new URL(r.url()).pathname) && r.ok());
  await action();
  await saved;
}

/** "+ New template", then a title, Priority = P1 and a line of body text on its page. */
async function createBugTemplate(page: Page, browser: Browser, email: string): Promise<void> {
  await caret(page).click();
  await expect(menu(page)).toContainText("Templates for Tracker");
  await entry(page, "Empty").waitFor();
  await menu(page).getByRole("menuitem", { name: "New template" }).click();
  const banner = page.getByRole("region", { name: "Template notice" });
  await expect(banner).toContainText("You’re editing a template in Tracker");
  await written(page, /\/pages\/[^/]+$/, () => page.getByLabel("Page title").fill("Bug"));
  await page.locator(".row-prop").filter({ hasText: "Priority" }).locator(".row-prop-value .editable").click();
  await written(page, /\/rows\/[^/]+$/, () => page.locator(".popover").getByText("P1", { exact: true }).click());
  await page.keyboard.press("Escape");
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await editor.click();
  await page.keyboard.type("Steps to reproduce");
  await expect(editor).toContainText("Steps to reproduce");
  // A browser with no local copy shows only what the server has: the body is synced before leaving.
  const fresh = await browser.newContext({ baseURL: origin });
  const user = await signIn(fresh, { email, name: "Template Owner" });
  const reader = await fresh.newPage();
  await reader.goto(page.url().replace(/\/u\/\d+\//, `/u/${user.accountIndex}/`));
  await expect(reader.locator(".bn-editor")).toContainText("Steps to reproduce", { timeout: 20_000 });
  await fresh.close();
  await banner.getByRole("link", { name: "Tracker" }).click();
  await expect(newButton(page)).toBeVisible();
}

async function openOptions(page: Page, name: string): Promise<void> {
  await caret(page).click();
  await entry(page, name).first().hover();
  await menu(page).getByRole("menuitem", { name: `Options for ${name}`, exact: true }).click();
}

async function setDefault(page: Page, name: string, scope: "For this view" | "For all views"): Promise<void> {
  await openOptions(page, name);
  await page.getByRole("menuitem", { name: "Set as default" }).click();
  await written(page, /\/templates\/default$/, () => page.getByRole("menuitem", { name: scope }).click());
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
}

/** Plain "New" (or a menu entry), then closes the peek it opens. */
async function makeRow(page: Page, action: () => Promise<unknown>): Promise<void> {
  await written(page, /\/rows$/, action);
  await expect(page).toHaveURL(/peek=/);
  await page.getByRole("button", { name: "Close peek" }).click();
  await expect(page).not.toHaveURL(/peek=/);
}

test.describe("CUJ-188 database templates", () => {
  test.use({ viewport: { width: 1300, height: 800 } });
  test.setTimeout(120_000);

  test("create a template, make rows from it, set defaults, duplicate and delete it", async ({ page, context, browser }) => {
    const db = await seed(context, page);
    await createBugTemplate(page, browser, db.email);
    await view(page, "Main").click();

    // A template is not a row, a sidebar page or a search hit.
    await expect(rows(page)).toHaveCount(0);
    await expect(page.locator(".sidebar")).not.toContainText("Bug");
    const found = await context.request.get(`${db.base}/search?q=Bug`, { headers: db.headers() });
    expect(found.ok(), await found.text()).toBe(true);
    expect(await found.text()).not.toContain('"Bug"');

    await caret(page).click();
    await makeRow(page, () => entry(page, "Bug").click());
    await expect(rows(page)).toHaveText([/Bug.*P1/]);
    await rows(page).first().getByText("Bug").hover();
    await page.locator(".t-row.t-body").first().getByRole("button", { name: /open/i }).click();
    await expect(peek(page)).toContainText("Steps to reproduce");
    await page.getByRole("button", { name: "Close peek" }).click();

    // This view only.
    await setDefault(page, "Bug", "For this view");
    await makeRow(page, () => newButton(page).click());
    await expect(rows(page)).toHaveText([/Bug/, /Bug/]);
    await view(page, "Second").click();
    await makeRow(page, () => newButton(page).click());
    await expect(rows(page).filter({ hasText: "P1" })).toHaveCount(2);
    await expect(rows(page)).toHaveCount(3);

    // "Empty" as this view's default is tagged, over the database's own default.
    await setDefault(page, "Empty", "For this view");
    await caret(page).click();
    await expect(entry(page, "Empty")).toContainText("Default");
    await expect(entry(page, "Bug")).not.toContainText("Default");
    await page.keyboard.press("Escape");

    // All views.
    await setDefault(page, "Bug", "For all views");
    await makeRow(page, () => newButton(page).click());
    await expect(rows(page).filter({ hasText: "P1" })).toHaveCount(3);

    // A second member sees the template in their menu.
    const other = await browser.newContext({ baseURL: origin, viewport: { width: 1300, height: 800 } });
    const email = uniqueEmail("cuj188-b");
    await signIn(other, { email, name: "Second Member" });
    await seedMember(other.request, { workspaceSlug: db.slug, email, role: "member" });
    const second = await signIn(other, { email, name: "Second Member" });
    const theirs = await other.newPage();
    await theirs.goto(db.url.replace(/^\/u\/\d+/, `/u/${second.accountIndex}`));
    await caret(theirs).click();
    await expect(entry(theirs, "Bug")).toContainText("Default");
    await theirs.keyboard.press("Escape");

    await openOptions(page, "Bug");
    await written(page, /\/duplicate$/, () => page.getByRole("menuitem", { name: "Duplicate" }).click());
    await expect(menu(page).locator(".tpl-row__pick")).toHaveCount(3);
    await caret(theirs).click();
    await expect(menu(theirs).locator(".tpl-row__pick")).toHaveCount(3);
    await other.close();

    const copy = menu(page).locator(".tpl-row").nth(1);
    await copy.hover();
    await copy.getByRole("menuitem", { name: /^Options for / }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await written(page, /\/templates\/[^/]+$/, () => page.getByRole("button", { name: "Delete template" }).click());
    await caret(page).click();
    await expect(menu(page).locator(".tpl-row__pick")).toHaveCount(2);
  });

  test("a template's icon follows its rows; templates reorder, lead back to their view and stay out of favorites", async ({ page, context }) => {
    await seed(context, page);
    await view(page, "Second").click();
    await caret(page).click();
    await entry(page, "Empty").waitFor();
    await written(page, /\/templates$/, () => menu(page).getByRole("menuitem", { name: "New template" }).click());
    const banner = page.getByRole("region", { name: "Template notice" });
    await expect(banner).toContainText("You’re editing a template in");
    await written(page, /\/pages\/[^/]+$/, () => page.getByLabel("Page title").fill("Idea"));
    await page.getByRole("button", { name: "Add icon" }).click();
    await written(page, /\/pages\/[^/]+$/, () => page.locator(".popover").getByRole("button", { name: "💡" }).first().click());

    // No favorite star, and no Activity on a template.
    await expect(page.getByRole("button", { name: "Favorite" })).toHaveCount(0);
    await page.getByRole("button", { name: "Page actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Activity" })).toHaveCount(0);
    await expect(page.getByRole("menuitem", { name: "Add to Favorites" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    // The database's name leads back to the view the template was made from.
    await banner.getByRole("link", { name: "Tracker" }).click();
    await expect(view(page, "Second")).toHaveAttribute("aria-selected", "true");

    await caret(page).click();
    await makeRow(page, () => entry(page, "Idea").click());
    await expect(rows(page).first()).toContainText("💡");
    await rows(page).first().getByText("Idea").hover();
    await rows(page).first().getByRole("button", { name: /open/i }).click();
    await expect(peek(page).locator(".peek-icon")).toHaveText("💡");
    await page.getByRole("button", { name: "Close peek" }).click();

    // A second, untitled template; drag it above the first.
    await caret(page).click();
    await written(page, /\/templates$/, () => menu(page).getByRole("menuitem", { name: "New template" }).click());
    await banner.getByRole("link", { name: "Tracker" }).click();
    await caret(page).click();
    const names = menu(page).locator(".tpl-row[data-template] .tpl-row__title");
    await expect(names).toHaveText(["Idea", "New page"]);
    await menu(page).locator(".tpl-row[data-template]").nth(1).hover();
    const handle = menu(page).getByRole("button", { name: "Reorder New page" });
    const from = await handle.boundingBox();
    const to = await menu(page).locator(".tpl-row[data-template]").first().boundingBox();
    await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
    await page.mouse.down();
    await written(page, /\/position$/, async () => {
      await page.mouse.move(to!.x + 10, to!.y + 2, { steps: 5 });
      await page.mouse.up();
    });
    await expect(names).toHaveText(["New page", "Idea"]);
    await page.keyboard.press("Escape");
    await page.reload();
    await caret(page).click();
    await expect(names).toHaveText(["New page", "Idea"]);
    // The menu focuses the first row, not its handle; plain arrows only move focus, Alt+arrows reorder.
    const picks = menu(page).locator(".tpl-row[data-template] .tpl-row__pick");
    await expect(picks.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu(page).getByRole("menuitem", { name: "Options for New page" })).toBeFocused();
    await expect(names).toHaveText(["New page", "Idea"]);
    await picks.nth(1).focus();
    await written(page, /\/position$/, () => page.keyboard.press("Alt+ArrowUp"));
    await expect(names).toHaveText(["Idea", "New page"]);
    await expect(picks.first()).toBeFocused();
    await written(page, /\/position$/, () => page.keyboard.press("Alt+ArrowDown"));
    await expect(names).toHaveText(["New page", "Idea"]);
    await expect(picks.nth(1)).toBeFocused();
    await page.keyboard.press("Escape");

    // "Set as default" opens beside the row menu, not over it.
    await openOptions(page, "Idea");
    await page.getByRole("menuitem", { name: "Set as default" }).click();
    const sub = await page.locator(".popover").filter({ hasText: "For this view" }).boundingBox();
    const rowMenu = await page.locator(".popover").filter({ hasText: "Duplicate" }).boundingBox();
    expect(sub!.x + sub!.width <= rowMenu!.x || sub!.x >= rowMenu!.x + rowMenu!.width).toBe(true);
  });
});
