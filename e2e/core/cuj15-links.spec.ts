// Core CUJ 15: reload on any URL, back/forward, page/view/row/block/comment links, 404.
// Unknown-route 404 and /n/ routing: cuj/23. Block-comment notification deep link: cuj/10. Back scroll: cuj/74.
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { seedMember } from "../helpers/seed.ts";

const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
const MAILPIT = process.env["MAILPIT_URL"] ?? "http://localhost:8026";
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

const title = (page: Page) => page.getByLabel("Page title");
const peek = (page: Page) => page.getByRole("complementary", { name: "Row peek" });
const sideLink = (page: Page, name: string) => page.locator(".sidebar").getByRole("link", { name, exact: true });
const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

test.use({ viewport: { width: 1300, height: 850 }, permissions: ["clipboard-read", "clipboard-write"] });

async function setup(page: Page, prefix: string) {
  const r = randomBytes(3).toString("hex");
  const user = await signIn(page.context(), { email: `${prefix}-${r}@test.local`, name: `Lin ${r}` });
  const { workspace } = await post<{ workspace: { id: string; slug: string } }>(page, user, { path: "/workspaces", data: { name: `Links ${r}` } });
  const tree = (await (await page.request.get(`/api/v1/workspaces/${workspace.id}/pages/tree`, { headers: headers(user) })).json()) as {
    teams: { id: string }[];
  };
  const teamId = tree.teams[0]?.id ?? "";
  const mk = async (name: string): Promise<string> =>
    (await post<{ page: { id: string } }>(page, user, { path: `/workspaces/${workspace.id}/pages`, data: { teamId, parentPageId: null, afterId: null, title: name } })).page.id;
  return { r, user, workspace, teamId, mk, base: `/u/${user.accountIndex}/w/${workspace.slug}` };
}

test("CUJ 15: reload on every kind of URL, and back/forward", async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const s = await setup(page, "core15-n");
  const first = await s.mk("First page");
  const second = await s.mk("Second page");
  const bundle = await post<{ collection: { id: string } }>(page, s.user, { path: `/workspaces/${s.workspace.id}/collections`, data: {
    parent: { type: "team", teamId: s.teamId },
    inline: false,
    title: "Link base",
  } });
  const dbUrl = `${s.base}/p/${bundle.collection.id}`;
  await page.goto(dbUrl);
  await page.getByRole("button", { name: "New", exact: true }).click();
  await expect(peek(page).getByLabel("Row title")).toBeFocused();
  await page.keyboard.type("Linked row");
  await peek(page).getByLabel("Row title").press("Tab");
  const rowId = new URL(page.url()).searchParams.get("peek") ?? "";
  await expect(page.locator(".t-row.t-body")).toContainText("Linked row");

  // Reload with the peek open, then on the row's own page.
  await page.reload();
  await expect(peek(page).getByLabel("Row title"), "peek survives reload").toHaveValue("Linked row");
  await page.goto(`${s.base}/p/${rowId}`);
  await page.reload();
  await expect(page.getByText("Linked row").first()).toBeVisible();
  await expect(page.locator(".page-body .bn-editor")).toBeVisible();

  const cases: [string, () => Promise<void>][] = [
    [s.base, async () => expect.soft(sideLink(page, "First page"), "home").toBeVisible()],
    [`${s.base}/p/${first}`, async () => expect.soft(title(page), "page").toHaveValue("First page")],
    [`${s.base}/search?q=Second`, async () => expect.soft(page.getByRole("option").filter({ hasText: "Second page" }), "search").toBeVisible()],
    [`${s.base}/trash`, async () => expect.soft(page.getByText("Trash is empty."), "trash").toBeVisible()],
  ];
  for (const [url, check] of cases) {
    await page.goto(url);
    await page.reload();
    await check();
    expect.soft(new URL(page.url()).pathname + new URL(page.url()).search, "URL kept on reload").toBe(url);
  }
  for (const tab of ["Appearance", "Members", "Notifications", "API tokens", "Connections"]) {
    await page.goto(`${s.base}/settings/appearance`);
    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: tab, exact: true }).click();
    if (tab !== "Appearance") await expect(page).not.toHaveURL(/appearance/);
    const url = page.url();
    await page.reload();
    await expect.soft(page.getByRole("navigation", { name: "Settings sections" }), `settings ${tab}`).toBeVisible();
    expect.soft(page.url(), `settings ${tab} URL`).toBe(url);
    await expect.soft(page.getByRole("heading", { name: "Page not found" })).toHaveCount(0);
  }

  // Back / forward through pages, a database view switch and a peek.
  await page.goto(`${s.base}/p/${first}`);
  await sideLink(page, "Second page").click();
  await expect(title(page)).toHaveValue("Second page");
  await sideLink(page, "Link base").click();
  await expect(page.getByRole("tab").first()).toBeVisible();
  const plainDb = page.url();
  const row = page.locator(".t-row.t-body").filter({ hasText: "Linked row" });
  await row.hover();
  await row.locator(".open-btn").click();
  await expect(peek(page)).toBeVisible();
  await page.goBack();
  await expect.soft(peek(page), "Back closes the peek").toHaveCount(0);
  expect.soft(page.url()).toBe(plainDb);
  await page.goBack();
  await expect.soft(title(page), "Back to second").toHaveValue("Second page");
  await page.goBack();
  await expect.soft(title(page), "Back to first").toHaveValue("First page");
  await page.goForward();
  await expect.soft(title(page), "Forward to second").toHaveValue("Second page");
  await page.goForward();
  await expect.soft(page.getByRole("tab").first(), "Forward to database").toBeVisible();
  await page.goForward();
  await expect.soft(peek(page), "Forward reopens the peek").toBeVisible();
  expect(second).not.toBe(first);

  // Copy link to view reopens the same view.
  await page.goto(dbUrl);
  await page.getByRole("button", { name: /add.*view/i }).first().click();
  await page.getByRole("menuitem", { name: /Board/ }).or(page.getByRole("button", { name: /^Board/ })).first().click();
  await expect(page).toHaveURL(/\?v=/);
  const viewUrl = page.url();
  const viewName = (await page.getByRole("tab", { selected: true }).innerText()).trim();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect.soft(page.getByRole("tab", { selected: true }), "view survives reload").toHaveText(viewName);
  await page.getByRole("tab", { selected: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Copy link to view" }).click();
  expect.soft(await clipboard(page), "view link").toBe(viewUrl);
  expect(errors).toEqual([]);
});

test("CUJ 15: copy page link, copy block link, signed-out deep link", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const s = await setup(page, "core15-b");
  const id = await s.mk("Long page");
  const url = `${s.base}/p/${id}`;
  await page.goto(url);
  const editor = page.locator(".page-body .bn-editor");
  await editor.click();
  for (let i = 1; i <= 45; i += 1) {
    await page.keyboard.type(`paragraph number ${i}`);
    await page.keyboard.press("Enter");
  }
  await page.keyboard.type(`TARGET ${s.r}`);
  await editor.getByText(`TARGET ${s.r}`).hover();
  await page.locator('.bn-side-menu [data-test="dragHandle"]').click();
  await page.getByRole("menuitem", { name: /Copy link to block/ }).click();
  await expect.poll(() => clipboard(page)).toContain("#block-");
  const blockLink = await clipboard(page);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Page actions" }).click();
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect.poll(() => clipboard(page)).toContain(`/p/`);
  const pageLink = await clipboard(page);
  expect(pageLink).toContain(id);

  const target = (p: Page) => p.locator(".page-body .bn-editor").getByText(`TARGET ${s.r}`);
  // Same account, new tab.
  const tab = await page.context().newPage();
  await tab.goto(blockLink);
  await expect.soft(target(tab), "block link scrolls to the block").toBeInViewport({ timeout: 20_000 });
  await expect.soft(tab.locator(".block-focus-highlight"), "block link highlights").toBeVisible();
  await expect(tab.locator(".block-focus-highlight")).toHaveCount(1);
  await tab.reload();
  await expect.soft(target(tab), "block link still scrolls after reload").toBeInViewport({ timeout: 20_000 });
  await tab.close();

  // Another member, signed out: sign in through the UI and land on the block.
  const email = `core15-m-${s.r}@test.local`;
  await seedMember(page.request, { workspaceSlug: s.workspace.slug, email, name: "Mo", role: "member" });
  const ctxB = await browser.newContext({ viewport: { width: 1300, height: 850 } });
  const pageB = await ctxB.newPage();
  await pageB.goto(blockLink);
  await expect(pageB).toHaveURL(/\/sign-in/);
  await pageB.getByLabel("Email").fill(email);
  await pageB.getByLabel("Name").fill("Mo");
  await pageB.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect.soft(pageB, "after sign-in returns to the linked page").toHaveURL(new RegExp(`/p/${id}`));
  await expect.soft(pageB, "after sign-in keeps the #block- target").toHaveURL(/#block-/);
  await expect.soft(target(pageB), "after sign-in scrolls to the block").toBeInViewport({ timeout: 20_000 });
  await expect.soft(pageB.locator(".block-focus-highlight"), "after sign-in highlights the block").toBeVisible();
  await expect(pageB.locator(".block-focus-highlight")).toHaveCount(1);
  await ctxB.close();
});

interface MailList {
  messages: { ID: string; To: { Address: string }[] }[];
}

test("CUJ 15: comment links from the inbox and the mail survive reload and sign-in", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const s = await setup(page, "core15-c");
  const id = await s.mk("Discussed page");
  const email = `core15-cm-${s.r}@test.local`;
  const name = `Mia${s.r}`;
  await seedMember(page.request, { workspaceSlug: s.workspace.slug, email, name, role: "member" });
  await page.goto(`${s.base}/p/${id}`);
  await page.locator(".page-body .bn-editor").click();
  await page.keyboard.type("Some text");
  await page.locator(".topbar").getByRole("button", { name: "Comments", exact: true }).click();
  const composer = page.getByRole("textbox", { name: "Comment on this page" });
  await composer.click();
  await page.keyboard.type(`see this ${s.r} @${name}`);
  await page.getByRole("option", { name, exact: true }).click();
  await page.locator(".comments-composer__submit").click();

  let mailId = "";
  await expect
    .poll(
      async () => {
        const res = await page.request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
        mailId = ((await res.json()) as MailList).messages[0]?.ID ?? "";
        return mailId;
      },
      { timeout: 90_000 },
    )
    .not.toBe("");
  const mail = (await (await page.request.get(`${MAILPIT}/api/v1/message/${mailId}`)).json()) as { Text: string };
  const link = /https?:\/\/\S*\/n\/[^\s>"]+/.exec(mail.Text)?.[0] ?? "";
  expect(link, mail.Text).not.toBe("");

  const ctxB = await browser.newContext({ viewport: { width: 1300, height: 850 } });
  const pageB = await ctxB.newPage();
  await pageB.goto(link);
  await expect(pageB).toHaveURL(/\/sign-in/);
  await pageB.getByLabel("Email").fill(email);
  await pageB.getByLabel("Name").fill(name);
  await pageB.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect.soft(pageB, "mail link lands on the thread").toHaveURL(new RegExp(`/p/${id}\\?thread=`), { timeout: 20_000 });
  // A page thread's link opens the page discussion, not the panel.
  const panel = pageB.getByRole("region", { name: "Discussions" });
  await expect.soft(panel, "thread open after mail link").toContainText(`see this ${s.r}`);
  await pageB.reload();
  await expect.soft(panel, "thread open after reload").toContainText(`see this ${s.r}`);
  await ctxB.close();
});

test("CUJ 15: missing and forbidden pages say so and leak nothing", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const s = await setup(page, "core15-x");
  const id = await s.mk(`Confidential ${s.r}`);
  const ctxB = await browser.newContext({ viewport: { width: 1300, height: 850 } });
  const stranger = await signIn(ctxB, { email: `core15-s-${s.r}@test.local`, name: "Stranger" });
  const pageB = await ctxB.newPage();
  const mine = `/u/${stranger.accountIndex}/w/${stranger.slug}`;
  const urls = [
    `${mine}/p/${randomUUID()}`,
    `${mine}/p/not-a-page-id`,
    `${mine}/p/${id}`,
    `/u/${stranger.accountIndex}/w/${s.workspace.slug}/p/${id}`,
    `/u/${stranger.accountIndex}/w/no-such-workspace-${s.r}`,
  ];
  for (const url of urls) {
    await pageB.goto(url);
    const missing = pageB.getByText(/not found|doesn.t exist|don.t have access|no access/i).first();
    await expect.soft(missing, `404 state for ${url}`).toBeVisible({ timeout: 20_000 });
    await expect.soft(pageB.locator("body"), `no leak on ${url}`).not.toContainText(`Confidential ${s.r}`);
  }
  await ctxB.close();
});
