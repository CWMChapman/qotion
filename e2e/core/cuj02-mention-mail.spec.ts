// CUJ 2: mentions -> inbox + delivered email (Mailpit) -> deep link; notification preferences.
// Already covered, not repeated: block-comment inbox badge/push/test-outbox/mute (cuj/10), body mention
// chip persistence (cuj/36), inbox panel dismissal (cuj/39, cuj/78), composer keys (cuj/62).
import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { expect as baseExpect, test } from "@playwright/test";
import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";

const expect = baseExpect.configure({ timeout: 20_000 });
test.describe.configure({ timeout: 240_000 });

const MAILPIT = process.env["MAILPIT_URL"] ?? "http://localhost:8026";
const origin = () => new URL(process.env["BASE_URL"] ?? "http://localhost:4363").origin;

interface Person { ctx: BrowserContext; page: Page; who: SignedIn; email: string; name: string }
interface Team { people: Person[]; wsSlug: string; close(): Promise<void> }

async function team(browser: Browser, names: string[], options: { timezoneId?: string } = {}): Promise<Team> {
  const rand = randomBytes(3).toString("hex");
  const people: Person[] = [];
  let wsSlug = "";
  for (const [i, base] of names.entries()) {
    const name = `${base} ${rand}`;
    const email = uniqueEmail(`core02-${base.toLowerCase()}`);
    const ctx = await browser.newContext({ viewport: { width: 1300, height: 850 }, ...options });
    if (i > 0) await seedMember(people[0]!.ctx.request, { workspaceSlug: wsSlug, email, name, role: "member" });
    const who = await signIn(ctx, { email, name });
    if (i === 0) {
      const res = await ctx.request.post("/api/v1/workspaces", {
        headers: { Origin: origin(), "X-TN-Account": String(who.accountIndex), "X-TN-User": who.userId, "X-TN-Mutation-Id": randomUUID() },
        data: { name: `Core02 ${rand}` },
      });
      expect(res.ok()).toBe(true);
      wsSlug = ((await res.json()) as { workspace: { slug: string } }).workspace.slug;
    }
    people.push({ ctx, page: await ctx.newPage(), who, email, name });
  }
  return { people, wsSlug, close: async () => { for (const p of people) await p.ctx.close(); } };
}

const wsUrl = (p: Person, slug: string) => `/u/${p.who.accountIndex}/w/${slug}`;

/** Creates a page through the sidebar, titles it and types one paragraph. */
async function newPage(p: Person, slug: string, { title, paragraph }: { title: string; paragraph: string }): Promise<string> {
  await p.page.goto(wsUrl(p, slug));
  await p.page.getByRole("navigation", { name: "Sidebar" }).getByRole("button", { name: "New page in General", exact: true }).click();
  await expect(p.page).toHaveURL(/\/p\/[^/?#]+$/);
  const id = new URL(p.page.url()).pathname.split("/").at(-1)!;
  await p.page.getByLabel("Page title").fill(title);
  await p.page.locator(".page-body .bn-editor .bn-inline-content").first().click();
  await p.page.keyboard.type(paragraph, { delay: 10 });
  await expect(p.page.locator(".page-body .bn-editor"), "the author sees their own paragraph").toContainText(paragraph);
  return id;
}

async function openPage(p: Person, slug: string, { id, paragraph }: { id: string; paragraph: string }): Promise<void> {
  await p.page.goto(`${wsUrl(p, slug)}/p/${id}`);
  await expect(p.page.locator(".page-body .bn-editor")).toContainText(paragraph);
}

async function typeMention(page: Page, box: Locator, { text, name }: { text: string; name: string }): Promise<void> {
  await box.click();
  await page.keyboard.type(`${text} @${name.split(" ")[0]}`, { delay: 10 });
  await page.getByRole("option", { name, exact: true }).click();
}

async function blockComment(p: Person, paragraph: string, { text, mention }: { text: string; mention: string[] }): Promise<void> {
  await p.page.locator(".page-body .bn-editor").getByText(paragraph).hover();
  await p.page.locator('.bn-side-menu [data-test="dragHandle"]').click();
  await p.page.getByRole("menuitem", { name: /^Comment/ }).click();
  const composer = p.page.getByRole("dialog", { name: "New comment" });
  const box = composer.getByRole("textbox");
  await box.click();
  await p.page.keyboard.type(text, { delay: 10 });
  for (const name of mention) await typeMention(p.page, box, { text: "", name });
  await composer.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(composer).toHaveCount(0);
  await expect(p.page.locator("[data-thread-id]").filter({ hasText: text }).first()).toBeVisible();
  await p.page.keyboard.press("Escape");
}

async function pageComment(p: Person, text: string, mention: string[]): Promise<void> {
  const box = p.page.getByRole("textbox", { name: "Comment on this page" });
  if (!(await box.isVisible())) await p.page.getByRole("main").getByRole("button", { name: "Comments", exact: true }).click();
  await box.click();
  await p.page.keyboard.type(text, { delay: 10 });
  for (const name of mention) await typeMention(p.page, box, { text: "", name });
  await p.page.getByRole("region", { name: "Comment on this page" }).getByRole("button", { name: "Comment", exact: true }).click();
  await expect(p.page.locator(".comments-panel [data-thread-id]").filter({ hasText: text })).toBeVisible();
}

interface Mail { ID: string; Subject: string; Snippet: string }
async function mails(p: Person): Promise<Mail[]> {
  const res = await p.ctx.request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${p.email}"`)}&limit=50`);
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { messages: Mail[] }).messages;
}

async function waitMail(p: Person, subject: string, containing: string): Promise<{ text: string; link: string }> {
  let found: { text: string; link: string } | null = null;
  await expect(async () => {
    for (const m of (await mails(p)).filter((x) => x.Subject === subject)) {
      const full = (await (await p.ctx.request.get(`${MAILPIT}/api/v1/message/${m.ID}`)).json()) as { Text: string; HTML: string };
      if (!full.Text.includes(containing)) continue;
      const link = /href="([^"]*\/n\/[^"]*)"/.exec(full.HTML)?.[1]?.replaceAll("&amp;", "&");
      expect(link, full.HTML).toBeTruthy();
      found = { text: full.Text, link: link! };
    }
    expect(found, `mail "${subject}" containing "${containing}"; got ${JSON.stringify((await mails(p)).map((m) => [m.Subject, m.Snippet]))}`).not.toBeNull();
  }).toPass({ timeout: 60_000 });
  return found!;
}

async function expectThreadOpen(page: Page, pageId: string, { text, block }: { text: string; block: boolean }): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`/p/${pageId}\\?thread=[^#]+${block ? "#block-" : "$"}`));
  // A block thread opens in its popover, a page thread in the page discussion.
  await expect(page.locator("[data-thread-id]").filter({ hasText: text }).first()).toBeInViewport();
}

test("block and page comment mentions send mail whose deep link opens the thread; inbox does too", async ({ browser }) => {
  const t = await team(browser, ["Alice", "Bob"]);
  const [a, b] = t.people as [Person, Person];
  try {
    const rand = randomBytes(3).toString("hex");
    const title = `Plan ${rand}`;
    const para = `Paragraph ${rand}`;
    const id = await newPage(a, t.wsSlug, { title, paragraph: para });
    await openPage(b, t.wsSlug, { id, paragraph: para });
    await blockComment(b, para, { text: `blockmsg-${rand}`, mention: [a.name] });
    await openPage(b, t.wsSlug, { id, paragraph: para });
    await pageComment(b, `pagemsg-${rand}`, [a.name]);

    const subject = `${b.name} mentioned you in ${title}`;
    const blockMail = await waitMail(a, subject, `blockmsg-${rand}`);
    const pageMail = await waitMail(a, subject, `pagemsg-${rand}`);
    expect(new URL(blockMail.link).origin).toBe(origin());
    expect((await mails(a)).filter((m) => m.Subject === subject)).toHaveLength(2);
    expect(await mails(b), "the author gets no mail").toHaveLength(0);

    await a.page.goto(blockMail.link);
    await expectThreadOpen(a.page, id, { text: `blockmsg-${rand}`, block: true });
    await a.page.goto(pageMail.link);
    await expectThreadOpen(a.page, id, { text: `pagemsg-${rand}`, block: false });

    // Inbox: the page-comment mention row opens its thread (block row: cuj/10).
    await a.page.goto(wsUrl(a, t.wsSlug));
    await a.page.getByRole("navigation", { name: "Sidebar" }).getByRole("button", { name: /^Inbox/ }).click();
    const rows = a.page.getByRole("complementary", { name: "Inbox" }).getByRole("button", { name: new RegExp(`${b.name} mentioned you`) });
    await expect(rows).toHaveCount(2);
    await rows.filter({ hasText: `pagemsg-${rand}` }).click();
    await expectThreadOpen(a.page, id, { text: `pagemsg-${rand}`, block: false });
  } finally {
    await t.close();
  }
});

test("a signed-out recipient follows the mail link, signs in through the form and lands on the thread", async ({ browser }) => {
  const t = await team(browser, ["Alice", "Bob"]);
  const [a, b] = t.people as [Person, Person];
  const fresh = await browser.newContext({ viewport: { width: 1300, height: 850 } });
  try {
    const rand = randomBytes(3).toString("hex");
    const para = `Paragraph ${rand}`;
    const id = await newPage(a, t.wsSlug, { title: `Out ${rand}`, paragraph: para });
    await openPage(b, t.wsSlug, { id, paragraph: para });
    await blockComment(b, para, { text: `outmsg-${rand}`, mention: [a.name] });
    const mail = await waitMail(a, `${b.name} mentioned you in Out ${rand}`, `outmsg-${rand}`);

    const page = await fresh.newPage();
    await page.goto(mail.link);
    await expect(page).toHaveURL(/\/sign-in\?next=/);
    await page.getByLabel("Email").fill(a.email);
    await page.getByLabel("Name").fill(a.name);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expectThreadOpen(page, id, { text: `outmsg-${rand}`, block: true });
  } finally {
    await fresh.close();
    await t.close();
  }
});

test("an @mention typed in the page body reaches inbox and mail, and the link opens the page", async ({ browser }) => {
  const t = await team(browser, ["Alice", "Bob"]);
  const [a, b] = t.people as [Person, Person];
  try {
    const rand = randomBytes(3).toString("hex");
    const para = `Paragraph ${rand}`;
    const id = await newPage(a, t.wsSlug, { title: `Body ${rand}`, paragraph: para });
    await openPage(b, t.wsSlug, { id, paragraph: para });
    await b.page.locator(".page-body .bn-editor").getByText(para).click();
    await b.page.keyboard.press("End");
    await b.page.keyboard.type(" cc @Alice", { delay: 30 });
    await b.page.getByRole("option", { name: a.name }).getByRole("button").click();
    await expect(b.page.locator(".ProseMirror .mention")).toHaveText(`@${a.name}`);

    // Wait on any sender, then check the sender softly so the deep link and inbox are still exercised.
    let subject = "";
    await expect(async () => {
      subject = (await mails(a)).find((m) => m.Subject.endsWith(`mentioned you in Body ${rand}`))?.Subject ?? "";
      expect(subject).not.toBe("");
    }).toPass({ timeout: 60_000 });
    expect.soft(subject, "the mail names who mentioned you").toBe(`${b.name} mentioned you in Body ${rand}`);
    const mail = await waitMail(a, subject, "mentioned you");
    await a.page.goto(mail.link);
    await expect(a.page).toHaveURL(new RegExp(`/p/${id}(\\?[^#]*)?#block-`));
    await expect(a.page.locator(".block-focus-highlight")).toBeVisible();
    await a.page.getByRole("navigation", { name: "Sidebar" }).getByRole("button", { name: /^Inbox/ }).click();
    await expect(
      a.page.getByRole("complementary", { name: "Inbox" }).getByRole("button", { name: /mentioned/ }),
    ).toHaveCount(1);
    await expect
      .soft(a.page.getByRole("complementary", { name: "Inbox" }).getByRole("button", { name: /mentioned/ }), "inbox names the sender")
      .toContainText(`${b.name} mentioned you`);
  } finally {
    await t.close();
  }
});

async function notificationSettings(p: Person, slug: string): Promise<void> {
  await p.page.goto(`${wsUrl(p, slug)}/settings/notifications`);
  await expect(p.page.getByRole("combobox", { name: "Email notifications" })).toBeVisible();
}

async function saved(page: Page, action: () => Promise<unknown>): Promise<void> {
  const response = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().includes("/notifications/"));
  await action();
  expect((await response).ok()).toBe(true);
}

test("email preferences: mentions (default), all activity, off and muted control what is delivered", async ({ browser }) => {
  // Carol is the control: her default-prefs mention mail proves the job ran before asserting absence.
  const t = await team(browser, ["Alice", "Bob", "Carol"]);
  const [a, b, c] = t.people as [Person, Person, Person];
  try {
    const rand = randomBytes(3).toString("hex");
    const title = `Prefs ${rand}`;
    const para = `Paragraph ${rand}`;
    const id = await newPage(a, t.wsSlug, { title, paragraph: para });
    await openPage(b, t.wsSlug, { id, paragraph: para });
    const mentioned = `${b.name} mentioned you in ${title}`;
    const commented = `${b.name} commented on ${title}`;
    const count = async () => (await mails(a)).length;
    const settle = () => a.page.waitForTimeout(8_000);

    await notificationSettings(a, t.wsSlug);
    const email = a.page.getByRole("combobox", { name: "Email notifications" });
    await expect(email).toHaveValue("mentions");
    await pageComment(b, `d-plain-${rand}`, []);
    await pageComment(b, `d-mention-${rand}`, [a.name, c.name]);
    await waitMail(a, mentioned, `d-mention-${rand}`);
    await settle();
    expect(await count(), "mentions-only: no mail for a plain comment").toBe(1);

    await saved(a.page, () => email.selectOption("all"));
    await pageComment(b, `all-plain-${rand}`, []);
    await waitMail(a, commented, `all-plain-${rand}`);
    expect(await count()).toBe(2);

    await saved(a.page, () => email.selectOption("off"));
    await pageComment(b, `off-mention-${rand}`, [a.name, c.name]);
    await waitMail(c, mentioned, `off-mention-${rand}`);
    await settle();
    expect(await count(), "email off: no mail").toBe(2);

    await saved(a.page, () => email.selectOption("all"));
    await saved(a.page, () => a.page.getByRole("switch", { name: "Mute this workspace" }).click());
    await expect(email).toBeDisabled();
    await pageComment(b, `muted-mention-${rand}`, [a.name, c.name]);
    await waitMail(c, mentioned, `muted-mention-${rand}`);
    await settle();
    expect(await count(), "muted: no mail").toBe(2);
  } finally {
    await t.close();
  }
});

test("digest opt-in persists and the daily digest is delivered", async ({ browser }) => {
  // The digest goes out when the recipient's local hour is 8: put the browser in such a zone.
  if (new Date().getUTCMinutes() >= 57) await new Promise((r) => setTimeout(r, 200_000));
  let offset = (8 - new Date().getUTCHours() + 24) % 24;
  if (offset > 14) offset -= 24;
  const zone = offset === 0 ? "UTC" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
  const t = await team(browser, ["Alice", "Bob"], { timezoneId: zone });
  const [a, b] = t.people as [Person, Person];
  try {
    const rand = randomBytes(3).toString("hex");
    const para = `Paragraph ${rand}`;
    const id = await newPage(a, t.wsSlug, { title: `Digest ${rand}`, paragraph: para });
    await notificationSettings(a, t.wsSlug);
    const box = a.page.getByRole("switch", { name: "Daily digest" });
    await expect(box).not.toBeChecked();
    await saved(a.page, () => box.click());
    await a.page.reload();
    await expect(box).toBeChecked();
    await expect(a.page.getByText(`Time zone: ${zone}`)).toBeVisible();

    await openPage(b, t.wsSlug, { id, paragraph: para });
    await pageComment(b, `digest-${rand}`, [a.name]);
    await waitMail(a, `${b.name} mentioned you in Digest ${rand}`, `digest-${rand}`);

    // Fire the hourly cron tick now (test DB of the 4363 server) instead of waiting for the top of the hour.
    const require = createRequire(new URL("../../apps/server/package.json", import.meta.url));
    const { Client } = require("pg") as { Client: new (o: object) => { connect(): Promise<void>; query(q: string): Promise<unknown>; end(): Promise<void> } };
    const db = new Client({ connectionString: process.env["CORE_DB_URL"] ?? "postgres://tn:tn@127.0.0.1:55432/tn_v1_vo4" });
    await db.connect();
    await db.query(`insert into pgboss.job (name, data) values ('daily-digest-tick', '{"v":1}')`);
    await db.end();

    await expect(async () => {
      const others = (await mails(a)).filter((m) => !m.Subject.includes("mentioned you"));
      expect(others.map((m) => m.Subject), "a digest mail").toHaveLength(1);
    }).toPass({ timeout: 90_000 });
  } finally {
    await t.close();
  }
});
