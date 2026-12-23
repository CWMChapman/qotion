// Shared setup for the CUJ-4 view specs: two real accounts in one team workspace, API seeding, view selection.
import { randomBytes, randomUUID } from "node:crypto";
import { type Browser, type BrowserContext, type Locator, type Page, expect as base } from "@playwright/test";
import { type SignedIn, signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";

export const expect = base.configure({ timeout: 20_000 });
export const origin = (): string => new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;

export interface Def { id: string; name: string; type: string; config: { options?: { id: string; name: string }[] } }
export interface Row { id: string; title: string; props: Record<string, unknown> }
export interface ViewCfg {
  id: string; name: string; type: string; visible: string[]; widths: Record<string, number>;
  sorts: { propertyId: string; direction: string }[]; group?: { propertyId: string }; filter?: unknown; quickFilters: unknown[];
}
export interface Actor { user: SignedIn; context: BrowserContext; page: Page }
export interface Team { a: Actor; b: Actor; slug: string; workspaceId: string }

const heads = (a: Actor): Record<string, string> => ({
  Origin: origin(), "X-TN-Account": String(a.user.accountIndex), "X-TN-User": a.user.userId,
});

export async function post<T>(a: Actor, path: string, data: object): Promise<T> {
  const res = await a.page.request.post(path, { headers: { ...heads(a), "X-TN-Mutation-Id": randomUUID(), "Idempotency-Key": randomUUID() }, data, timeout: 120_000 });
  expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

export async function team(browser: Browser, page: Page, context: BrowserContext): Promise<Team> {
  const ua = await signIn(context, { email: uniqueEmail("cuj04a"), name: "Ann Views" });
  const a: Actor = { user: ua, context, page };
  const name = `Views ${randomBytes(3).toString("hex")}`;
  const ws = (await post<{ workspace: { id: string; slug: string } }>(a, "/api/v1/workspaces", { name })).workspace;
  const email = uniqueEmail("cuj04b");
  await seedMember(context.request, { workspaceSlug: ws.slug, email, name: "Ben Views", role: "member" });
  const ctxB = await browser.newContext({ viewport: { width: 1400, height: 900 }, timezoneId: "UTC" });
  const ub = await signIn(ctxB, { email, name: "Ben Views" });
  return { a, b: { user: ub, context: ctxB, page: await ctxB.newPage() }, slug: ws.slug, workspaceId: ws.id };
}

const api = (t: Team, db: string): string => `/api/v1/workspaces/${t.workspaceId}/collections/${db}`;

export async function bundle(t: Team, db: string): Promise<{ defs: Def[]; views: ViewCfg[] }> {
  const res = await t.a.page.request.get(api(t, db), { headers: heads(t.a) });
  expect(res.ok()).toBe(true);
  const body = (await res.json()) as { properties: { def: Def }[]; views: { config: ViewCfg }[] };
  return { defs: body.properties.map((p) => p.def), views: body.views.map((v) => v.config) };
}

export async function rows(t: Team, db: string): Promise<Row[]> {
  const out: Row[] = [];
  let cursor: string | null = null;
  do {
    const res = await t.a.page.request.get(`${api(t, db)}/rows${cursor === null ? "" : `?cursor=${encodeURIComponent(cursor)}`}`, { headers: heads(t.a) });
    expect(res.ok()).toBe(true);
    const body = (await res.json()) as { rows: Row[]; nextCursor: string | null };
    out.push(...body.rows);
    cursor = body.rows.length === 0 ? null : body.nextCursor;
  } while (cursor !== null);
  return out;
}

export const def = (defs: Def[], name: string): Def => {
  const found = defs.find((d) => d.name === name);
  if (found === undefined) throw new Error(`no property ${name}`);
  return found;
};
export const opt = (d: Def, name: string): string => {
  const found = d.config.options?.find((o) => o.name === name);
  if (found === undefined) throw new Error(`no option ${name} on ${d.name}`);
  return found.id;
};
export const optName = (d: Def, id: unknown): string | undefined => d.config.options?.find((o) => o.id === id)?.name;

export async function open(t: Team, who: Actor, db: string): Promise<void> {
  await who.page.goto(`/u/${who.user.accountIndex}/w/${t.slug}/p/${db}`);
  // A phone shows the active view as a pill instead of tabs.
  await expect(who.page.getByRole("tab").or(who.page.locator(".view-pill")).first()).toBeVisible();
}

export async function selectView(page: Page, name: string): Promise<void> {
  const tab = page.getByRole("tab", { name, exact: true });
  const more = page.getByRole("button", { name: /more…$/ });
  const pill = page.locator(".view-pill");
  await expect(tab.or(more).or(pill).first()).toBeVisible();
  if ((await pill.count()) > 0) {
    await pill.click();
    await page.locator(".vs-select", { hasText: name }).click();
  } else if ((await tab.count()) > 0) await tab.click();
  else {
    await more.click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  }
}

export async function addView(page: Page, label: "Table" | "Board" | "Calendar" | "List"): Promise<void> {
  await page.getByRole("button", { name: "Add view" }).click();
  await page.getByRole("menuitem", { name: label, exact: true }).click();
  await expect(page.getByRole("tab", { name: label, selected: true })).toBeVisible();
}

export const titles = (page: Page) => page.locator(".t-row.t-body .t-cell.t-title .editable");
export const titleTexts = async (page: Page): Promise<string[]> => (await titles(page).allInnerTexts()).map((s) => s.trim());
export const column = (page: Page, name: string) => page.locator(".b-col").filter({ has: page.locator(".b-head", { hasText: name }) });
export const day = (page: Page, n: number) => page.locator(".cal-day:not(.out)").nth(n - 1);

export const listTitles = (page: Page) => page.locator(".list-row .list-name");
export const cardTitles = (page: Page, group: string) => column(page, group).locator(".b-card .b-name");

export async function viewSettings(page: Page): Promise<Locator> {
  await page.locator(".view-tools").getByRole("button", { name: "More" }).click();
  return page.getByRole("dialog", { name: "View settings" });
}

/** A database made by API with a Status select (Todo, Doing, Done), a Points number and the given rows, opened by A. */
export async function taskDb(t: Team, seed: [title: string, status: string, points: number][]): Promise<string> {
  const base = `/api/v1/workspaces/${t.workspaceId}`;
  const tree = (await (await t.a.page.request.get(`${base}/pages/tree`, { headers: heads(t.a) })).json()) as { teams: { id: string }[] };
  const db = (await post<{ collection: { id: string } }>(t.a, `${base}/collections`, { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Tasks" })).collection.id;
  const colors = ["red", "blue", "green"];
  const options = ["Todo", "Doing", "Done"].map((name, i) => ({ id: randomUUID(), name, color: colors[i] }));
  await post(t.a, `${api(t, db)}/properties`, { name: "Status", type: "select", config: { options } });
  await post(t.a, `${api(t, db)}/properties`, { name: "Points", type: "number" });
  const { defs } = await bundle(t, db);
  const titleId = defs.find((d) => d.type === "title")?.id ?? "";
  for (const [title, status, points] of seed) {
    await post(t.a, `${api(t, db)}/rows`, {
      props: { [titleId]: [{ text: title }], [def(defs, "Status").id]: opt(def(defs, "Status"), status), [def(defs, "Points").id]: points },
    });
  }
  await open(t, t.a, db);
  return db;
}

/**
 * A touch long press at the middle of `from`: carried to `to` and lifted, or released where it started. A press
 * that stays put is sent as a gesture, so the browser knows it is a long press and fires no click after it.
 */
export async function longPress(page: Page, from: Locator, to?: { x: number; y: number }): Promise<void> {
  const box = await from.boundingBox();
  if (box === null) throw new Error("longPress: nothing to press");
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  if (to === undefined) {
    await cdp.send("Input.synthesizeTapGesture", { ...start, duration: 900, gestureSourceType: "touch" });
  } else {
    const send = (type: "touchStart" | "touchMove" | "touchEnd", points: { x: number; y: number }[]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points });
    await send("touchStart", [start]);
    // Longer than the lift delay of both the card and the list row.
    await page.waitForTimeout(700);
    for (let i = 1; i <= 8; i += 1) {
      await send("touchMove", [{ x: start.x + ((to.x - start.x) * i) / 8, y: start.y + ((to.y - start.y) * i) / 8 }]);
    }
    await send("touchEnd", []);
  }
  await cdp.detach();
}
