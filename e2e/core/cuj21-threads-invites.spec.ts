// 31.4: a page's comment threads through trash, restore and duplicate (D7: a copy carries none).
// 44: the invite triggers (workspace invite mail; teamspace add in the inbox) and a followed page.
import { randomBytes, randomUUID } from "node:crypto";
import { expect as baseExpect, test } from "@playwright/test";
import type { Browser, BrowserContext } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";

const expect = baseExpect.configure({ timeout: 20_000 });
test.describe.configure({ timeout: 180_000 });

const MAILPIT = process.env["MAILPIT_URL"] ?? "http://localhost:8026";
const origin = () => new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;

interface Person { ctx: BrowserContext; who: SignedIn; email: string; name: string }

async function person(browser: Browser, base: string): Promise<Person> {
  const name = `${base} ${randomBytes(3).toString("hex")}`;
  const email = uniqueEmail(`core21-${base.toLowerCase()}`);
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 850 } });
  return { ctx, name, email, who: await signIn(ctx, { email, name }) };
}

type Request = [method: "GET" | "POST" | "PUT", path: string, data?: unknown];

async function call<T>(p: Person, ...[method, path, data]: Request): Promise<{ status: number; body: T }> {
  const headers = { Origin: origin(), "X-TN-Account": String(p.who.accountIndex), "X-TN-User": p.who.userId, "X-TN-Mutation-Id": randomUUID() };
  const res = await p.ctx.request.fetch(path, { method, headers, ...(data === undefined ? {} : { data }) });
  const text = await res.text();
  const body = (text === "" ? null : JSON.parse(text)) as T;
  // The request/response log kept as evidence.
  console.log(`${p.name.split(" ")[0]} ${method} ${path} ${data === undefined ? "" : JSON.stringify(data)} -> ${res.status()} ${text.replace(/"link":"[^"]*"/, '"link":"<redacted>"').slice(0, 600)}`);
  return { status: res.status(), body };
}

interface Thread { id: string; anchor: { kind: string }; comments: unknown[] }
interface Item { type: string; actor: { name: string | null } | null; page: { id: string; title: string } | null; team?: { id: string; name: string } | null; excerpt: string | null }

const text = (value: string) => ({ v: 1, spans: [{ type: "text", text: value }] });
const threadsOf = async (p: Person, pageId: string) =>
  (await call<{ threads: Thread[] }>(p, "GET", `/api/v1/comments?pageId=${pageId}&includeResolved=true`)).body.threads;
const inbox = async (p: Person, workspaceId: string) =>
  (await call<{ items: Item[] }>(p, "GET", `/api/v1/notifications?workspaceId=${workspaceId}`)).body.items;

async function workspace(owner: Person): Promise<{ id: string; slug: string; teamId: string }> {
  const made = await call<{ workspace: { id: string; slug: string } }>(owner, "POST", "/api/v1/workspaces", { name: `Core21 ${randomBytes(4).toString("hex")}` });
  expect(made.status).toBe(201);
  const { id, slug } = made.body.workspace;
  const teams = await call<{ teams: { id: string; name: string }[] }>(owner, "GET", `/api/v1/workspaces/${id}/teams`);
  return { id, slug, teamId: teams.body.teams.find((t) => t.name === "General")!.id };
}

async function createPage(p: Person, ws: { id: string; teamId: string }, title: string): Promise<string> {
  const res = await call<{ page: { id: string } }>(p, "POST", `/api/v1/workspaces/${ws.id}/pages`, { teamId: ws.teamId, parentPageId: null, afterId: null, title });
  expect(res.status).toBe(201);
  return res.body.page.id;
}

test("31.4 trash keeps threads readable but frozen, restore brings them back, a duplicate has none", async ({ browser }) => {
  const a = await person(browser, "Alice");
  try {
    const ws = await workspace(a);
    const pageId = await createPage(a, ws, "Carry");
    // A block thread needs a real block of the page body: type one and read its id.
    const view = await a.ctx.newPage();
    await view.goto(`/u/${a.who.accountIndex}/w/${ws.slug}/p/${pageId}`);
    await view.locator(".page-body .bn-editor .bn-inline-content").first().click();
    await view.keyboard.type("A paragraph to comment on");
    const blockId = await view.locator('.page-body .bn-editor [data-node-type="blockContainer"]').first().getAttribute("data-id");
    const first = await call<{ thread: Thread }>(a, "POST", "/api/v1/comments/threads", { pageId, body: text("page-level") });
    expect(first.status).toBe(201);
    expect((await call(a, "POST", "/api/v1/comments/threads", { pageId, blockId, body: text("on a block") })).status).toBe(201);
    const before = await threadsOf(a, pageId);
    expect(before.map((t) => t.anchor.kind).sort()).toEqual(["block", "page"]);

    const page = `/api/v1/workspaces/${ws.id}/pages/${pageId}`;
    expect((await call(a, "POST", `${page}/trash`, {})).status).toBe(200);
    expect(await threadsOf(a, pageId)).toEqual(before);
    const frozen = await call<{ error: { code: string } }>(a, "POST", `/api/v1/comments/threads/${first.body.thread.id}/replies`, { body: text("too late") });
    expect(frozen.body.error.code).toBe("PAGE_TRASHED");

    expect((await call(a, "POST", `${page}/restore`, {})).status).toBe(200);
    expect(await threadsOf(a, pageId)).toEqual(before);

    const copy = await call<{ page: { id: string } }>(a, "POST", `${page}/duplicate`, {});
    expect(copy.status).toBe(201);
    expect(await threadsOf(a, copy.body.page.id)).toEqual([]);
    expect(await threadsOf(a, pageId)).toEqual(before);
  } finally {
    await a.ctx.close();
  }
});

test("44 a workspace invite is mailed and accepting it joins; a teamspace add and a followed page reach the inbox and mail", async ({ browser }) => {
  const a = await person(browser, "Alice");
  const b = await person(browser, "Bob");
  const c = await person(browser, "Carol");
  try {
    const ws = await workspace(a);
    const mailsTo = async (p: Person) => {
      const res = await a.ctx.request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${p.email}"`)}`);
      return ((await res.json()) as { messages: { ID: string; Subject: string }[] }).messages;
    };

    // Workspace invite: mail only (the invitee has no inbox there yet).
    const invite = await call<{ emailSent: boolean }>(a, "POST", `/api/v1/workspaces/${ws.id}/invitations`, { email: b.email, role: "member", mode: "strict" });
    expect(invite.status).toBe(201);
    expect(invite.body.emailSent).toBe(true);
    let token = "";
    await expect(async () => {
      const [mail] = await mailsTo(b);
      expect(mail, "invite mail").toBeTruthy();
      const full = (await (await a.ctx.request.get(`${MAILPIT}/api/v1/message/${mail!.ID}`)).json()) as { Text: string };
      token = /\/invite\/([A-Za-z0-9_-]+)/.exec(full.Text)?.[1] ?? "";
      expect(token).not.toBe("");
      console.log(`mail to Bob: ${mail!.Subject}`);
    }).toPass({ timeout: 60_000 });
    expect((await call(b, "POST", "/api/v1/invitations/accept", { token })).status).toBe(200);
    expect(await inbox(b, ws.id), "accepting your own invite notifies you of nothing").toEqual([]);

    // Teamspace add: the in-app invite. Bob's inbox badge updates live.
    await seedMember(a.ctx.request, { workspaceSlug: ws.slug, email: c.email, name: c.name, role: "member" });
    const bobPage = await b.ctx.newPage();
    await bobPage.goto(`/u/${b.who.accountIndex}/w/${ws.slug}`);
    const inboxButton = bobPage.getByRole("navigation", { name: "Sidebar" }).getByRole("button", { name: /^Inbox/ });
    await expect(inboxButton).toBeVisible();
    const team = await call<{ team: { id: string } }>(a, "POST", `/api/v1/workspaces/${ws.id}/teams`, { name: "Design", visibility: "closed" });
    expect(team.status).toBe(201);
    expect((await call(a, "POST", `/api/v1/workspaces/${ws.id}/teams/${team.body.team.id}/members`, { userId: b.who.userId, role: "member" })).status).toBeLessThan(300);
    await expect(inboxButton).toContainText("1");
    await inboxButton.click();
    await expect(bobPage.getByRole("complementary", { name: "Inbox" })).toContainText("Design");
    if (process.env["EVIDENCE_DIR"]) await bobPage.screenshot({ path: `${process.env["EVIDENCE_DIR"]}/44.invite-team-added-inbox.png` });
    const added = await inbox(b, ws.id);
    expect(added.map((i) => i.type)).toEqual(["team_added"]);
    expect(added[0]!.actor?.name).toBe(a.name);
    expect(added[0]!.team?.name).toBe("Design");

    // Followed page: Carol watches it and hears of a comment that neither mentions her nor replies to her.
    const pageId = await createPage(a, ws, "Followed");
    expect((await call(c, "PUT", `/api/v1/notifications/watches/${pageId}`, { state: "watch" })).status).toBe(200);
    const prefs = await call<{ prefs: Record<string, unknown>; version: number }>(c, "GET", `/api/v1/notifications/prefs?workspaceId=${ws.id}`);
    expect((await call(c, "PUT", "/api/v1/notifications/prefs", { workspaceId: ws.id, prefs: { ...prefs.body.prefs, email: "all" } })).status).toBe(200);
    expect((await call(b, "POST", "/api/v1/comments/threads", { pageId, body: text("news for followers") })).status).toBe(201);
    await expect(async () => {
      const items = await inbox(c, ws.id);
      expect(items).toHaveLength(1);
      expect(items[0]!.actor?.name).toBe(b.name);
      expect(items[0]!.page).toEqual({ id: pageId, title: "Followed" });
      expect(items[0]!.excerpt).toContain("news for followers");
    }).toPass({ timeout: 60_000 });
    await expect(async () => {
      const subjects = (await mailsTo(c)).map((m) => m.Subject);
      console.log(`mails to Carol: ${JSON.stringify(subjects)}`);
      expect(subjects).toContain(`${b.name} commented on Followed`);
    }).toPass({ timeout: 60_000 });
  } finally {
    await a.ctx.close();
    await b.ctx.close();
    await c.ctx.close();
  }
});
