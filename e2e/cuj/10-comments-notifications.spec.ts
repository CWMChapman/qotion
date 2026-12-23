import { randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { registerFakePushSubscription, type FakePushSubscription } from "../helpers/push.ts";
import { seedMember } from "../helpers/seed.ts";

interface Outbox {
  mail: { to: string; subject: string }[];
  push: { userId: string; endpoint: string }[];
}

function baseOrigin(): string {
  return new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
}

function accountHeaders(who: SignedIn): Record<string, string> {
  return { "X-TN-Account": String(who.accountIndex), "X-TN-User": who.userId };
}

async function createTeamWorkspace(
  request: APIRequestContext,
  owner: SignedIn,
  name: string,
): Promise<{ id: string; slug: string }> {
  const res = await request.post("/api/v1/workspaces", {
    headers: { Origin: baseOrigin(), ...accountHeaders(owner), "X-TN-Mutation-Id": randomUUID() },
    data: { name },
  });
  if (!res.ok()) throw new Error(`createTeamWorkspace: failed with ${res.status()}: ${await res.text()}`);
  const body = (await res.json()) as { workspace: { id: string; slug: string } };
  return body.workspace;
}

async function readOutbox(request: APIRequestContext, to: string, userId: string): Promise<Outbox> {
  const qs = new URLSearchParams({ to, user: userId });
  const res = await request.get(`/api/test/outbox?${qs.toString()}`);
  if (!res.ok()) throw new Error(`readOutbox: failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as Outbox;
}

/** Counts mention mails and pushes for A, the recipient, after the outbox settles. */
async function mentionCounts(
  request: APIRequestContext,
  recipient: { email: string; userId: string },
  sub: FakePushSubscription,
): Promise<{ mails: number; pushes: number }> {
  const outbox = await readOutbox(request, recipient.email, recipient.userId);
  return {
    mails: outbox.mail.filter((m) => m.subject.includes("mentioned you")).length,
    pushes: outbox.push.filter((p) => p.endpoint === sub.endpoint).length,
  };
}

/** Types `text`, then an `@` query for `name`, and picks the matching suggestion. */
async function typeMention(page: Page, composer: Locator, mention: { text: string; name: string }): Promise<void> {
  const { text, name } = mention;
  await composer.click();
  await page.keyboard.type(`${text}@${name.split(" ")[0] ?? name}`);
  const option = page.getByRole("option", { name, exact: true });
  await expect(option).toBeVisible();
  await option.click();
}

test.describe("CUJ-10 comments, mentions, and notifications", () => {
  test("a block comment mention reaches A's inbox, mail and push, and stays one each under mute", async ({
    page,
    context,
    browser,
  }) => {
    const rand = randomBytes(3).toString("hex");
    const nameA = `Alice ${rand}`;
    const nameB = `Bob ${rand}`;
    const emailA = `cuj10-${rand}@test.local`;
    const emailB = uniqueEmail("cuj10-b");
    const ctxB = await browser.newContext();

    try {
      // 1. A and B sign in; B is a member of A's team workspace; A creates a page with a paragraph.
      const a = await signIn(context, { email: emailA, name: nameA });
      const ws = await createTeamWorkspace(context.request, a, `Comments ${rand}`);
      await seedMember(context.request, { workspaceSlug: ws.slug, email: emailB, name: nameB, role: "member" });
      const b = await signIn(ctxB, { email: emailB, name: nameB });
      const pageB = await ctxB.newPage();

      await page.goto(`/u/${a.accountIndex}/w/${ws.slug}`);
      const sidebarA = page.getByRole("navigation", { name: "Sidebar" });
      await sidebarA.getByRole("button", { name: "New page in General", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/u/${a.accountIndex}/w/${ws.slug}/p/`));
      const pageId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
      const editorA = page.locator(".page-body .bn-editor");
      await expect(editorA).toBeVisible();
      await editorA.click();
      await page.keyboard.type(`Launch paragraph ${rand}`);

      const sub = await registerFakePushSubscription(page, a);

      // 2. B opens the page, picks "Comment" from the block handle menu, and mentions A.
      await pageB.goto(`/u/${b.accountIndex}/w/${ws.slug}/p/${pageId}`);
      const editorB = pageB.locator(".page-body .bn-editor");
      await expect(editorB).toContainText(`Launch paragraph ${rand}`);
      await editorB.getByText(`Launch paragraph ${rand}`).hover();
      await pageB.locator('.bn-side-menu [data-test="dragHandle"]').click();
      await pageB.getByRole("menuitem", { name: /^Comment/ }).click();
      const composerB = pageB.getByTestId("inline-composer").getByRole("textbox", { name: "Add a comment" });
      await typeMention(pageB, composerB, { text: "Please review ", name: nameA });
      await pageB.locator(".comments-composer__submit").click();

      // 3. A's inbox badge updates live (no reload) and opens the mention.
      await expect(page.getByRole("button", { name: "Inbox, 1 unread" })).toBeVisible();
      await page.getByRole("button", { name: "Inbox, 1 unread" }).click();
      const item = page.getByRole("button", { name: new RegExp(`${nameB} mentioned you`) }).first();
      await expect(item).toBeVisible();
      await item.click();

      // 4. The deep link lands on the page, highlights the block, and opens its thread popover, not the panel.
      await expect(page).toHaveURL(new RegExp(`/p/${pageId}\\?thread=.+#block-`));
      await expect(page.locator(".comment-block, .comment-range")).toHaveText(`Launch paragraph ${rand}`);
      const popover = page.getByTestId("thread-popover");
      await expect(popover).toContainText("Please review");
      await expect(popover.getByRole("region", { name: "Comment thread" })).toHaveCount(1);
      await expect(page.locator(".comment-block--active, .comment-range--active")).toHaveText(`Launch paragraph ${rand}`);
      // A mention of the reader shows their real name, marked as their own.
      await expect(popover.locator(".comment-mention--self")).toHaveText(`@${nameA}`);
      await expect(page.getByRole("complementary", { name: "Comments" })).toHaveCount(0);

      // 5. A receives exactly one mail and one push.
      const recipient = { email: emailA, userId: a.userId };
      await expect.poll(async () => (await mentionCounts(context.request, recipient, sub)).mails).toBe(1);
      await expect.poll(async () => (await mentionCounts(context.request, recipient, sub)).pushes).toBe(1);

      // 6. Edge: A mutes the workspace; B replies with another mention; A's badge shows 1 again and
      //    the outbox still holds one mail and one push.
      await page.getByRole("navigation", { name: "Sidebar" }).getByRole("link", { name: "Settings", exact: true }).click();
      await page
        .getByRole("navigation", { name: "Settings sections" })
        .getByRole("link", { name: "Notifications", exact: true })
        .click();
      const mute = page.getByRole("switch", { name: "Mute this workspace" });
      await mute.check();
      await expect(mute).toBeChecked();

      await pageB.goto(`/u/${b.accountIndex}/w/${ws.slug}/p/${pageId}`);
      await pageB.getByRole("main").getByRole("button", { name: "Comments", exact: true }).click();
      const replyB = pageB.getByRole("textbox", { name: "Reply" }).first();
      await typeMention(pageB, replyB, { text: "Again ", name: nameA });
      await pageB.getByRole("button", { name: "Reply", exact: true }).first().click();

      await expect(page.getByRole("button", { name: "Inbox, 1 unread" })).toBeVisible();
      await expect.poll(async () => (await mentionCounts(context.request, recipient, sub)).mails).toBe(1);
      await expect.poll(async () => (await mentionCounts(context.request, recipient, sub)).pushes).toBe(1);
    } finally {
      await ctxB.close();
    }
  });
});
