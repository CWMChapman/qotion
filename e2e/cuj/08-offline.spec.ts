import { randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";

interface Created {
  id: string;
}

function baseOrigin(): string {
  return new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
}

interface Actor {
  context: BrowserContext;
  who: SignedIn;
}

interface SendInput {
  method: "post" | "put";
  path: string;
  data: unknown;
  ifMatch?: number;
}

async function send<T>({ context, who }: Actor, input: SendInput): Promise<T> {
  const { method, path, data, ifMatch } = input;
  const res = await context.request[method](path, {
    headers: {
      Origin: baseOrigin(),
      "X-TN-Account": String(who.accountIndex),
      "X-TN-User": who.userId,
      "X-TN-Mutation-Id": randomUUID(),
      ...(ifMatch === undefined ? {} : { "If-Match": String(ifMatch) }),
    },
    data,
  });
  if (!res.ok()) throw new Error(`${method.toUpperCase()} ${path} failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

const post = <T>(actor: Actor, path: string, data: unknown): Promise<T> => send<T>(actor, { method: "post", path, data });

interface ViewDoc {
  version: number;
  config: { id: string; visible: string[] };
}

/** Adds a "Done" checkbox property and makes it visible in the database's first view. */
async function addCheckboxColumn(actor: Actor, collectionRoot: string): Promise<void> {
  const prop = await post<{ property: { def: Created } }>(actor, `${collectionRoot}/properties`, { name: "Done", type: "checkbox" });
  const got = await actor.context.request.get(collectionRoot, {
    headers: { "X-TN-Account": String(actor.who.accountIndex), "X-TN-User": actor.who.userId },
  });
  const view = ((await got.json()) as { views: ViewDoc[] }).views[0];
  if (view === undefined) throw new Error("addCheckboxColumn: database has no view");
  const config = { ...view.config, visible: [...new Set([...view.config.visible, prop.property.def.id])] };
  const viewPath = collectionRoot.replace(/\/collections\/[^/]+$/, `/views/${view.config.id}`);
  await send(actor, { method: "put", path: viewPath, data: { config }, ifMatch: view.version });
}

interface Seeded {
  a: SignedIn;
  emailB: string;
  workspaceId: string;
  slug: string;
  pageP: string;
  pageQ: string;
  collectionId: string;
}

/** A creates a team workspace, page P ("Offline P"), page Q (never opened), a database with a checkbox property and one row. */
async function seedWorkspace(context: BrowserContext, suffix: string): Promise<Seeded> {
  const a = await signIn(context, { email: uniqueEmail("cuj8a"), name: "Offline Alice" });
  const actor: Actor = { context, who: a };
  const ws = await post<{ workspace: { id: string; slug: string } }>(actor, "/api/v1/workspaces", {
    name: `Offline ${suffix}`,
  });
  const { id: workspaceId, slug } = ws.workspace;
  const emailB = uniqueEmail("cuj8b");
  await seedMember(context.request, { workspaceSlug: slug, email: emailB, name: "Offline Bob", role: "member" });

  const detail = await context.request.get(`/api/v1/workspaces/${workspaceId}`, {
    headers: { "X-TN-Account": String(a.accountIndex), "X-TN-User": a.userId },
  });
  const teams = ((await detail.json()) as { teams: { id: string; isDefault: boolean }[] }).teams;
  const teamId = (teams.find((t) => t.isDefault) ?? teams[0])?.id;
  if (teamId === undefined) throw new Error("seedWorkspace: workspace has no team");

  const pages = `/api/v1/workspaces/${workspaceId}/pages`;
  const p = await post<{ page: Created }>(actor, pages, { teamId, parentPageId: null, afterId: null, title: `Offline P ${suffix}` });
  const q = await post<{ page: Created }>(actor, pages, { teamId, parentPageId: null, afterId: null, title: `Never opened Q ${suffix}` });
  const db = await post<{ collection: Created }>(actor, `/api/v1/workspaces/${workspaceId}/collections`, {
    parent: { type: "team", teamId },
    inline: false,
    title: `Offline DB ${suffix}`,
  });
  const collectionId = db.collection.id;
  await addCheckboxColumn(actor, `/api/v1/workspaces/${workspaceId}/collections/${collectionId}`);
  await post(actor, `/api/v1/workspaces/${workspaceId}/collections/${collectionId}/rows`, { props: {} });
  return { a, emailB, workspaceId, slug, pageP: p.page.id, pageQ: q.page.id, collectionId };
}

async function swControlled(page: Page): Promise<void> {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 20_000 });
}

async function cachedKeys(page: Page, userId: string): Promise<string[]> {
  return page.evaluate(
    (name) =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onerror = () => reject(new Error("open failed"));
        open.onsuccess = () => {
          const tx = open.result.transaction("responses", "readonly");
          const req = tx.objectStore("responses").getAllKeys();
          req.onsuccess = () => {
            open.result.close();
            resolve(req.result.map(String));
          };
          req.onerror = () => reject(new Error("keys failed"));
        };
      }),
    `tn:v1:${userId}`,
  );
}

async function dbNames(page: Page): Promise<string[]> {
  return page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name ?? ""));
}

test.describe("CUJ-8 offline read, edit, replay (prod web build)", () => {
  test("Q1: setOffline fails SW-controlled fetches and /collab sockets", async ({ page, context }) => {
    const s = await signIn(context, { email: uniqueEmail("cuj8q"), name: "Q1 Tester" });
    await page.goto(`/u/${s.accountIndex}/w/${s.slug}`);
    await swControlled(page);
    await context.setOffline(true);
    try {
      const fetchFailed = await page.evaluate(() => fetch("/api/v1/me").then(() => false, () => true));
      expect(fetchFailed).toBe(true);
      const socketOpened = await page.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            const proto = location.protocol === "https:" ? "wss:" : "ws:";
            const ws = new WebSocket(`${proto}//${location.host}/collab`);
            ws.onopen = () => resolve(true);
            ws.onerror = () => resolve(false);
            ws.onclose = () => resolve(false);
          }),
      );
      expect(socketOpened).toBe(false);
    } finally {
      await context.setOffline(false);
    }
  });

  test("reads, edits and replays offline; never-opened page needs a connection; sign-out wipes the user's databases", async ({
    page,
    context,
    browser,
  }) => {
    const suffix = randomBytes(3).toString("hex");
    const s = await seedWorkspace(context, suffix);
    const { a, slug, workspaceId, pageP, pageQ, collectionId } = s;
    const base = `/u/${a.accountIndex}/w/${slug}`;
    const sidebar = page.getByRole("navigation", { name: "Sidebar" });
    const editor = page.locator(".page-body .bn-editor");

    // 1. A opens P, writes "before", then opens the database (both online).
    await page.goto(`${base}/p/${pageP}`);
    await expect(editor).toBeVisible();
    await editor.click();
    await page.keyboard.type("before");
    await expect(editor).toContainText("before");
    await sidebar.getByRole("link", { name: `Offline DB ${suffix}` }).click();
    await expect(page).toHaveURL(new RegExp(`/p/${collectionId}$`));
    // By name: each row also has its "Select row" checkbox (row multi-select, PAR-DBT#1).
    const checkbox = page.getByRole("checkbox", { name: "Done" });
    await expect(checkbox).toHaveCount(1);
    await expect(checkbox).toHaveAttribute("aria-checked", "false");
    await sidebar.getByRole("link", { name: `Offline P ${suffix}` }).click();
    await expect(editor).toContainText("before");

    // 2. The service worker controls the page and the read cache holds the keys offline needs (N1).
    await swControlled(page);
    const ws = `/api/v1/workspaces/${workspaceId}`;
    await expect
      .poll(async () => {
        const keys = await cachedKeys(page, a.userId);
        return [ws, `${ws}/pages/${pageP}`, `${ws}/collections/${collectionId}`, `${ws}/collections/${collectionId}/rows`].map(
          (want) => keys.some((k) => k === want || k.startsWith(`${want}?`)),
        );
      })
      .toEqual([true, true, true, true]);

    // 3. Offline reload: P is still readable from the cached shell and read cache.
    await context.setOffline(true);
    await page.reload();
    await expect(editor).toContainText("before");

    // 4. Edit the body, then toggle the checkbox on the cached database.
    await editor.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" offline-edit");
    await expect(editor).toContainText("offline-edit");
    await sidebar.getByRole("link", { name: `Offline DB ${suffix}` }).click();
    await expect(checkbox).toHaveCount(1);
    await checkbox.click();
    await expect(checkbox).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("status").filter({ hasText: "Offline · 2 pending" })).toBeVisible();

    // Edge: a page that was never opened has nothing cached.
    await sidebar.getByRole("link", { name: `Never opened Q ${suffix}` }).click();
    await expect(page).toHaveURL(new RegExp(`/p/${pageQ}$`));
    await expect(page.getByText("This page needs a connection")).toBeVisible();

    // 5. Back online: B sees the body text and the checked row.
    await context.setOffline(false);
    const ctxB = await browser.newContext();
    try {
      const b = await signIn(ctxB, { email: s.emailB, name: "Offline Bob" });
      const pageB = await ctxB.newPage();
      const baseB = `/u/${b.accountIndex}/w/${slug}`;
      await pageB.goto(`${baseB}/p/${pageP}`);
      await expect(pageB.locator(".page-body .bn-editor")).toContainText("offline-edit", { timeout: 20_000 });
      await pageB.goto(`${baseB}/p/${collectionId}`);
      await expect(pageB.getByRole("checkbox", { name: "Done" })).toHaveAttribute("aria-checked", "true", { timeout: 20_000 });
    } finally {
      await ctxB.close();
    }

    // 6. Edge: signing out A removes every IndexedDB database of that user.
    await page.goto(`${base}/p/${pageP}`);
    expect((await dbNames(page)).some((n) => n.startsWith(`tn:v1:${a.userId}`))).toBe(true);
    await page.locator("button.account-switcher__trigger").click();
    await page.getByRole("button", { name: /^Log out [^o]/ }).first().click();
    await expect(page).toHaveURL(/\/sign-in/);
    await expect.poll(async () => (await dbNames(page)).filter((n) => n.startsWith(`tn:v1:${a.userId}`))).toEqual([]);
  });
});
