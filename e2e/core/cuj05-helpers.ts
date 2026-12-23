// CUJ 5 (property types): two real accounts in one shared workspace, seeded by API, driven by clicks.
import { randomUUID } from "node:crypto";
import { type Browser, type BrowserContext, type Locator, type Page, expect } from "@playwright/test";
import { type SignedIn, signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";

const origin = () => new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;

export interface Db {
  a: SignedIn;
  collection: string;
  url: string;
  ids: Record<string, string>;
  add: (name: string, type: string, config?: object) => Promise<string>;
  row: (props: Record<string, unknown>) => Promise<string>;
  second: () => Promise<Page>;
  rowUrl: (rowId: string) => string;
}

export async function makeDb(browser: Browser, context: BrowserContext): Promise<Db> {
  const a = await signIn(context, { email: uniqueEmail("core05a"), name: "Props Owner" });
  const headers = () => ({ Origin: origin(), "X-TN-Account": String(a.accountIndex), "X-TN-User": a.userId, "X-TN-Mutation-Id": randomUUID(), "Idempotency-Key": randomUUID() });
  const call = async <T>(path: string, data: object): Promise<T> => {
    const res = await context.request.post(path, { headers: headers(), data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
    return (await res.json()) as T;
  };
  const { workspace } = await call<{ workspace: { id: string; slug: string } }>("/api/v1/workspaces", { name: `Props ${randomUUID().slice(0, 6)}` });
  const emailB = uniqueEmail("core05b");
  await seedMember(context.request, { workspaceSlug: workspace.slug, email: emailB, name: "Props Member", role: "member" });
  const base = `/api/v1/workspaces/${workspace.id}`;
  const tree = (await (await context.request.get(`${base}/pages/tree`, { headers: headers() })).json()) as { teams: Array<{ id: string }> };
  const made = await call<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> }>(`${base}/collections`, {
    parent: { type: "team", teamId: tree.teams[0]?.id },
    inline: false,
    title: "Core props",
  });
  const collection = made.collection.id;
  const ids: Record<string, string> = { Name: made.properties.find((p) => p.def.type === "title")?.def.id ?? "" };
  const prefix = (index: number) => `/u/${index}/w/${workspace.slug}/p/`;
  let bIndex = 0;
  return {
    a,
    collection,
    ids,
    url: prefix(a.accountIndex) + collection,
    rowUrl: (rowId) => prefix(a.accountIndex) + rowId,
    add: async (name, type, config) => {
      const r = await call<{ property: { def: { id: string } } }>(`${base}/collections/${collection}/properties`, { name, type, ...(config ? { config } : {}) });
      ids[name] = r.property.def.id;
      // The API does not add a new property to the view's columns (the UI does), so do that here.
      const bundle = (await (await context.request.get(`${base}/collections/${collection}`, { headers: headers() })).json()) as {
        views: Array<{ version: number; config: { id: string; visible: string[] } }>;
      };
      const view = bundle.views[0];
      if (view !== undefined && !view.config.visible.includes(r.property.def.id)) {
        const put = await context.request.put(`${base}/views/${view.config.id}`, {
          headers: { ...headers(), "If-Match": String(view.version) },
          data: { config: { ...view.config, visible: [...view.config.visible, r.property.def.id] } },
        });
        expect(put.ok(), await put.text()).toBe(true);
      }
      return r.property.def.id;
    },
    row: async (props) => (await call<{ row: { id: string } }>(`${base}/collections/${collection}/rows`, { props })).row.id,
    second: async () => {
      const other = await browser.newContext();
      const b = await signIn(other, { email: emailB, name: "Props Member" });
      bIndex = b.accountIndex;
      const page = await other.newPage();
      await page.goto(prefix(bIndex) + collection);
      return page;
    },
  };
}

export const option = (name: string, color = "blue") => ({ id: randomUUID(), name, color });
export const statusConfig = ([todo, doing, done]: [{ id: string }, { id: string }, { id: string }], options: object[]) => ({
  options,
  groups: [
    { id: "to_do", name: "To-do", optionIds: [todo.id] },
    { id: "in_progress", name: "In progress", optionIds: [doing.id] },
    { id: "complete", name: "Complete", optionIds: [done.id] },
  ],
});
export const title = (text: string) => [{ text }];

export const rows = (page: Page): Locator => page.locator(".t-row.t-body");
export const header = (page: Page, name: string): Locator => page.locator(".t-head .t-hcell").filter({ has: page.locator(".t-hname", { hasText: new RegExp(`^${name}$`) }) });
export const titles = async (page: Page): Promise<string[]> =>
  (await page.locator(".t-row.t-body .t-cell.t-title").allInnerTexts()).map((t) => t.replace(/OPEN/g, "").trim());

/** The cell of `column` in the row at `index`. */
export async function cell(page: Page, column: string, index = 0): Promise<Locator> {
  await expect(header(page, column)).toBeVisible();
  const names = await page.locator(".t-head .t-hname").allTextContents();
  return rows(page).nth(index).locator(".t-cell").nth(names.indexOf(column));
}

export const saved = (page: Page, method: string, part: RegExp) =>
  page.waitForResponse((r) => r.request().method() === method && part.test(r.url()) && r.ok());

export const rowProp = (page: Page, name: string): Locator =>
  page.locator(".row-prop").filter({ has: page.locator(".row-prop-label", { hasText: new RegExp(`^${name}$`) }) });

export async function editProperty(page: Page, name: string): Promise<void> {
  await header(page, name).click();
  await page.getByRole("menuitem", { name: "Edit property" }).click();
  await expect(page.locator(".prop-editor")).toBeVisible();
}

/** Picks in a styled picker, or in the native select older builds use for the same control. */
export async function pick(page: Page, label: string, choice: string): Promise<void> {
  const control = page.getByRole("button", { name: label, exact: true }).or(page.getByRole("combobox", { name: label, exact: true })).last();
  await expect(control).toBeVisible();
  if ((await control.evaluate((e) => e.tagName)) === "SELECT") {
    const raw: Record<string, string> = { Number: "number", "Number with commas": "number_with_commas", Percent: "percent" };
    await control.selectOption(label === "Number format" ? (raw[choice] ?? choice) : { label: choice });
    return;
  }
  await control.click();
  await page.locator(".picker-menu").getByRole("menuitem", { name: choice, exact: true }).click();
}

// Option editor: a submenu per option, or (older builds) inline controls on each row.
export const optionRows = (page: Page): Locator => page.locator(".prop-editor__option");
export const optionNames = (page: Page): Promise<string[]> =>
  optionRows(page).evaluateAll((items) => items.map((li) => li.querySelector("input")?.value ?? li.textContent?.trim() ?? ""));
export async function optionRow(page: Page, name: string): Promise<Locator> {
  await expect.poll(() => optionNames(page)).toContain(name);
  return optionRows(page).nth((await optionNames(page)).indexOf(name));
}
const inline = async (row: Locator) => (await row.getByRole("textbox", { name: "Option name" }).count()) > 0;
export async function addOption(page: Page, name: string): Promise<void> {
  const input = page.getByRole("textbox", { name: "New option name" });
  if (!(await input.isVisible())) await page.getByRole("button", { name: "Add an option" }).click();
  await input.fill(name);
  await input.press("Enter");
}
/** Opens a row's submenu; it stays open after a colour pick and may then cover its own button. */
async function openOptionMenu(row: Locator): Promise<void> {
  const more = row.getByRole("button", { name: "Option actions" });
  if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
}
export async function renameOption(page: Page, from: string, to: string): Promise<void> {
  const row = await optionRow(page, from);
  if (await inline(row)) {
    const input = row.getByRole("textbox", { name: "Option name" });
    await input.fill(to);
    await input.press("Enter");
    await input.blur();
    return;
  }
  await openOptionMenu(row);
  await page.locator(".option-submenu").getByRole("textbox", { name: "Option name" }).fill(to);
  await page.keyboard.press("Enter");
}
export async function recolorOption(page: Page, name: string, color: string): Promise<void> {
  const row = await optionRow(page, name);
  if (await inline(row)) return void (await row.getByRole("combobox", { name: /colou?r/i }).selectOption(color.toLowerCase()));
  await openOptionMenu(row);
  await page.locator(".option-submenu").getByRole("menuitem", { name: color }).click();
}
export async function moveOptionUp(page: Page, name: string): Promise<void> {
  const row = await optionRow(page, name);
  const up = row.getByRole("button", { name: "Move option up" });
  if (await up.count()) return up.click();
  await row.getByRole("button", { name: "Drag to reorder" }).press("ArrowUp");
}
export async function deleteOption(page: Page, name: string): Promise<void> {
  const row = await optionRow(page, name);
  if (!(await inline(row))) {
    await openOptionMenu(row);
    await page.locator(".option-submenu").getByRole("menuitem", { name: "Delete", exact: true }).click();
    return;
  }
  await row.getByRole("button", { name: /delete|remove/i }).click({ timeout: 5_000 });
}

export interface SessionApi {
  collectionUrl: string;
  post: <T>(path: string, data: object) => Promise<T>;
  /** Sets the visible properties of every view of `type`. */
  show: (type: string, visible: string[]) => Promise<void>;
  /** Property ids by name. */
  propertyIds: () => Promise<Record<string, string>>;
}

/** API calls as whoever `page` is signed in as: the app's own identity headers, read from one of its requests. */
export async function sessionApi(page: Page, db: Db): Promise<SessionApi> {
  const seen = page.waitForRequest((r) => r.url().includes(`/collections/${db.collection}`) && r.headers()["x-tn-user"] !== undefined);
  await page.reload();
  const req = await seen;
  const sent = req.headers();
  const collectionUrl = req.url().slice(0, req.url().indexOf(db.collection) + db.collection.length);
  const headers = () => ({
    Origin: origin(), "X-TN-Account": sent["x-tn-account"] ?? "", "X-TN-User": sent["x-tn-user"] ?? "", "X-TN-Mutation-Id": randomUUID(), "Idempotency-Key": randomUUID(),
  });
  return {
    collectionUrl,
    post: async <T>(path: string, data: object): Promise<T> => {
      const res = await page.request.post(path, { headers: headers(), data });
      expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
      return (await res.json()) as T;
    },
    propertyIds: async () => {
      const bundle = (await (await page.request.get(collectionUrl, { headers: headers() })).json()) as {
        properties: Array<{ def: { id: string; name: string } }>;
      };
      return Object.fromEntries(bundle.properties.map((p) => [p.def.name, p.def.id]));
    },
    show: async (type, visible) => {
      const bundle = (await (await page.request.get(collectionUrl, { headers: headers() })).json()) as {
        views: Array<{ version: number; config: { id: string; type: string; visible: string[] } }>;
      };
      const views = bundle.views.filter((v) => v.config.type === type);
      expect(views.length, `views of type ${type}`).toBeGreaterThan(0);
      const root = collectionUrl.slice(0, collectionUrl.indexOf("/collections/"));
      for (const view of views) {
        const res = await page.request.put(`${root}/views/${view.config.id}`, {
          headers: { ...headers(), "If-Match": String(view.version) },
          data: { config: { ...view.config, visible } },
        });
        expect(res.ok(), await res.text()).toBe(true);
      }
    },
  };
}
