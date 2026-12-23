// Core CUJ 10: search (titles, body, property values), recents, trashed excluded, live for a second member.
// Palette keys, filters and "trashed recents forgotten" are already covered by cuj/38 and cuj/63.
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { seedMember } from "../helpers/seed.ts";

const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
const headers = (u: SignedIn) => ({
  Origin: origin,
  "X-TN-Account": String(u.accountIndex),
  "X-TN-User": u.userId,
  "X-TN-Mutation-Id": randomUUID(),
});

async function post<T>(page: Page, user: SignedIn, { path, data }: { path: string; data: object }): Promise<T> {
  const res = await page.request.post(`/api/v1${path}`, { headers: headers(user), data });
  expect(res.ok(), `${path} ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

const palette = (page: Page) => page.getByRole("dialog", { name: "Search" });
const input = (page: Page) => palette(page).getByRole("combobox", { name: "Search" });
const options = (page: Page) => palette(page).getByRole("option");

/** Opens the palette with the keyboard, types the query and waits for the server's answer to it. */
async function query(page: Page, q: string): Promise<void> {
  if ((await palette(page).count()) > 0) await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(input(page)).toBeFocused();
  // The palette keeps the last query and its hits; empty it so the same words are searched again.
  await input(page).fill("");
  const answered = page.waitForResponse((r) => r.url().includes("/search?") && r.url().includes(q.split(" ")[0] ?? q), { timeout: 10_000 });
  await input(page).fill(q);
  await (await answered).finished();
  await expect(palette(page).getByRole("listbox", { name: "Results" })).not.toHaveAttribute("aria-busy", "true");
}

async function finds(page: Page, q: string, { title, label }: { title: string; label: string }): Promise<void> {
  await expect
    .soft(async () => {
      await query(page, q);
      await expect(options(page).filter({ hasText: title }).first()).toBeVisible({ timeout: 3_000 });
    }, label)
    .toPass({ timeout: 60_000 });
  await page.keyboard.press("Escape");
}

async function findsNothing(page: Page, q: string, label: string): Promise<void> {
  await expect
    .soft(async () => {
      await query(page, q);
      await expect(palette(page).getByText("No results")).toBeVisible({ timeout: 3_000 });
    }, label)
    .toPass({ timeout: 30_000 });
  await page.keyboard.press("Escape");
}

async function newTeamPage(page: Page, title: string, body: string): Promise<string> {
  const before = page.url();
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/pages/") && r.ok());
  await page.getByLabel("Page title").fill(title);
  await saved;
  await page.locator(".page-body .bn-editor").click();
  await page.keyboard.type(body);
  return new URL(page.url()).pathname.split("/").at(-1) ?? "";
}

async function trashOpenPage(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Page actions" }).click();
  await page.getByRole("menuitem", { name: "Move to Trash" }).click();
}

test.use({ viewport: { width: 1300, height: 850 } });

test("CUJ 10: title, body and property search; trash excludes and restore returns; second member and privacy", async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(480_000);
  const r = randomBytes(3).toString("hex");
  const a = await signIn(context, { email: `core10-a-${r}@test.local`, name: `Ann ${r}` });
  const { workspace } = await post<{ workspace: { id: string; slug: string } }>(page, a, { path: "/workspaces", data: { name: `Find ${r}` } });
  const emailB = `core10-b-${r}@test.local`;
  await seedMember(context.request, { workspaceSlug: workspace.slug, email: emailB, name: `Ben ${r}`, role: "member" });
  const ctxB = await browser.newContext({ viewport: { width: 1300, height: 850 } });
  const b = await signIn(ctxB, { email: emailB, name: `Ben ${r}` });
  const pageB = await ctxB.newPage();
  const base = (u: SignedIn) => `/u/${u.accountIndex}/w/${workspace.slug}`;

  const titleWord = `ttl${r}`;
  const bodyWord = `bdy${r}`;
  const textWord = `txt${r}`;
  const optionWord = `opt${r}`;
  const privWord = `prv${r}`;
  const pageTitle = `Alpha ${titleWord}`;

  await page.goto(base(a));
  await newTeamPage(page, pageTitle, `hidden in the body ${bodyWord} end`);

  // A database with a text and a select property; one row carries both unique values.
  const wsPath = `/workspaces/${workspace.id}`;
  const tree = (await (await page.request.get(`/api/v1${wsPath}/pages/tree`, { headers: headers(a) })).json()) as {
    teams: { id: string; name?: string }[];
  };
  const bundle = await post<{ collection: { id: string } }>(page, a, { path: `${wsPath}/collections`, data: {
    parent: { type: "team", teamId: tree.teams[0]?.id },
    inline: false,
    title: `Base ${r}`,
  } });
  const dbUrl = `${base(a)}/p/${bundle.collection.id}`;
  await page.goto(dbUrl);
  await page.getByRole("button", { name: "New", exact: true }).click();
  const peek = page.getByRole("complementary", { name: "Row peek" });
  await expect(peek.getByLabel("Row title")).toBeFocused();
  const rowTitle = `Rowling ${r}`;
  await page.keyboard.type(rowTitle);
  await peek.getByLabel("Row title").press("Tab");
  const rowId = new URL(page.url()).searchParams.get("peek") ?? "";
  expect(rowId).not.toBe("");
  // Properties and values are seeded through REST: add a text and a select property, then set them.
  const textProp = await post<{ property: { def: { id: string } } }>(page, a, { path: `${wsPath}/collections/${bundle.collection.id}/properties`, data: {
    name: "Memo",
    type: "text",
  } });
  const selProp = await post<{ property: { def: { id: string; config?: { options?: { id: string }[] } } } }>(page, a, { path: `${wsPath}/collections/${bundle.collection.id}/properties`, data: { name: "Kind", type: "select", config: { options: [{ id: randomUUID(), name: optionWord, color: "blue" }] } } });
  const patched = await page.request.patch(`/api/v1${wsPath}/rows/${rowId}`, {
    headers: headers(a),
    data: {
      props: {
        [textProp.property.def.id]: [{ type: "text", text: `memo ${textWord}` }],
        [selProp.property.def.id]: selProp.property.def.config?.options?.[0]?.id,
      },
    },
  });
  expect(patched.ok(), `row patch ${patched.status()} ${await patched.text()}`).toBe(true);

  // A private page of A.
  await page.goto(base(a));
  const before = page.url();
  await page.getByRole("button", { name: "New page", exact: true }).first().click();
  await expect.poll(() => page.url()).not.toBe(before);
  await page.getByLabel("Page title").fill(`Secret ${privWord}`);
  await expect(page.locator(".sidebar").getByRole("link", { name: `Secret ${privWord}` })).toBeVisible();

  await finds(page, titleWord, { title: pageTitle, label: "A finds by title" });
  await finds(page, bodyWord, { title: pageTitle, label: "A finds by body text" });
  await finds(page, textWord, { title: rowTitle, label: "A finds a row by text property value" });
  await finds(page, optionWord, { title: rowTitle, label: "A finds a row by select option name" });
  await finds(page, privWord, { title: `Secret ${privWord}`, label: "A finds own private page" });
  await pageB.goto(base(b));
  await expect(pageB.locator(".sidebar")).toBeVisible();
  await finds(pageB, bodyWord, { title: pageTitle, label: "B finds A's team page by body" });
  await findsNothing(pageB, privWord, "B must not find A's private page");

  // Opening a hit with Enter lands on the page.
  await query(page, titleWord);
  await expect(options(page).first()).toContainText(pageTitle);
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Page title")).toHaveValue(pageTitle);

  // Leave that query in the palette, as a user would, then trash the page: gone for A and for B.
  await query(page, titleWord);
  await expect(options(page).filter({ hasText: pageTitle })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await trashOpenPage(page);
  await expect(page.locator(".sidebar").getByRole("link", { name: pageTitle })).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+k");
  await expect
    .soft(options(page).filter({ hasText: pageTitle }), "reopened palette must not list the page just trashed")
    .toHaveCount(0, { timeout: 10_000 });
  await page.keyboard.press("Escape");
  await findsNothing(page, titleWord, "trashed page excluded by title");
  await findsNothing(page, bodyWord, "trashed page excluded by body");
  await findsNothing(pageB, bodyWord, "trashed page excluded for B");

  // Trash the database: its rows' values disappear too.
  await page.goto(dbUrl);
  await expect(page.getByRole("tab").first()).toBeVisible();
  await trashOpenPage(page);
  await expect(page.locator(".sidebar").getByRole("link", { name: `Base ${r}` })).toHaveCount(0);
  await findsNothing(page, textWord, "rows of a trashed database excluded");

  // Restore both from the Trash screen: searchable again.
  await page.goto(`${base(a)}/trash`);
  await page.getByRole("button", { name: `Restore ${pageTitle}` }).click();
  await expect(page.getByRole("button", { name: `Restore ${pageTitle}` })).toHaveCount(0);
  // Trash rows ignore clicks for a moment after the list shifts (SHIFT_LOCK_MS).
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: `Restore Base ${r}` }).click();
  await expect(page.getByRole("button", { name: `Restore Base ${r}` })).toHaveCount(0);
  await finds(page, bodyWord, { title: pageTitle, label: "restored page found again" });
  await finds(page, textWord, { title: rowTitle, label: "restored database row found again" });
  await ctxB.close();
});

test("CUJ 10: recents list the visited pages newest first and the full search view works by URL", async ({ page, context }) => {
  test.setTimeout(180_000);
  const r = randomBytes(3).toString("hex");
  const a = await signIn(context, { email: `core10-r-${r}@test.local`, name: "Rita" });
  const ws = (await (await page.request.get(`/api/v1/workspaces/${a.workspaceId}`, { headers: headers(a) })).json()) as {
    teams: { id: string }[];
  };
  const names = [`One ${r}`, `Two ${r}`, `Three ${r}`];
  for (const title of names) {
    await post(page, a, { path: `/workspaces/${a.workspaceId}/pages`, data: { teamId: ws.teams[0]?.id, parentPageId: null, afterId: null, title } });
  }
  const base = `/u/${a.accountIndex}/w/${a.slug}`;
  await page.goto(base);
  for (const name of [names[0], names[1], names[2], names[0]]) {
    await page.locator(".sidebar").getByRole("link", { name, exact: true }).click();
    await expect(page.getByLabel("Page title")).toHaveValue(name ?? "");
  }
  await page.reload();
  await expect(page.getByLabel("Page title")).toHaveValue(names[0] ?? "");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page).getByText("Recent", { exact: true })).toBeVisible();
  await expect(options(page).nth(0)).toContainText(names[0] ?? "");
  await expect(options(page).nth(1)).toContainText(names[2] ?? "");
  await expect(options(page).nth(2)).toContainText(names[1] ?? "");

  await page.goto(`${base}/search?q=Two`);
  await expect(page.getByRole("option").filter({ hasText: `Two ${r}` })).toBeVisible();
});
