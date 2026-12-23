import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";

const MOD = process.platform === "darwin" ? "Meta" : "Control";

async function newPage(page: Page, context: BrowserContext, email: string): Promise<void> {
  await page.setViewportSize({ width: 1300, height: 850 });
  const who = await signIn(context, { email, name: "Chrome Tester" });
  await page.goto(`/u/${who.accountIndex}/w/${who.slug}`);
  await page.getByRole("button", { name: "New page", exact: true }).first().click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  await expect(page.getByLabel("Page title")).toBeFocused();
  await page.locator(".ProseMirror .bn-inline-content").first().click();
}

const blocks = (page: Page, text: string): Locator =>
  page.locator('.page-body [data-node-type="blockContainer"]').filter({ hasText: text });

async function openHandleMenu(page: Page, text: string): Promise<void> {
  await blocks(page, text).first().locator(".bn-inline-content").hover();
  await page.locator('.bn-side-menu [data-test="dragHandle"]').click();
  await expect(page.getByRole("menuitem", { name: /Duplicate/ })).toBeVisible();
}

test.describe("CUJ-35 editor chrome", () => {
  test("the block handle menu duplicates and turns into, and Cmd+D duplicates", async ({ page, context }) => {
    await newPage(page, context, uniqueEmail("cuj35-menu"));
    await page.keyboard.type("alpha line", { delay: 20 });
    await openHandleMenu(page, "alpha line");
    for (const name of [/Turn into/, /Color/, /Copy link to block/, /Comment/, /Delete/]) {
      await expect(page.getByRole("menuitem", { name })).toBeVisible();
    }
    await page.getByRole("menuitem", { name: /Duplicate/ }).click();
    await expect(blocks(page, "alpha line")).toHaveCount(2);

    await blocks(page, "alpha line").last().locator(".bn-inline-content").click();
    await page.keyboard.press(`${MOD}+d`);
    await expect(blocks(page, "alpha line")).toHaveCount(3);

    await openHandleMenu(page, "alpha line");
    await page.getByRole("menuitem", { name: /Turn into/ }).hover();
    await page.getByRole("menuitem", { name: "Heading 1", exact: true }).click();
    await expect(page.locator(".page-body h1")).toHaveText("alpha line");
  });

  test("a commented block shows a margin badge that marks the thread without opening the panel", async ({ page, context }) => {
    await newPage(page, context, uniqueEmail("cuj35-comment"));
    await page.keyboard.type("commented line", { delay: 20 });
    await openHandleMenu(page, "commented line");
    await page.getByRole("menuitem", { name: /Comment/ }).click();
    const panel = page.getByRole("complementary", { name: "Comments" });
    const popover = page.getByTestId("thread-popover");
    const composer = page.getByTestId("inline-composer");
    await composer.getByRole("textbox", { name: "Add a comment" }).fill("please check");
    await composer.getByRole("button", { name: "Comment", exact: true }).click();
    await expect(popover).toContainText("please check");
    await expect(panel).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);

    const badge = page.locator(".page-body [data-comment-count]");
    await expect(badge).toHaveText("1");
    await expect(panel).toHaveCount(0);
    await badge.click();
    await expect(page.locator(".page-body .comment-range--active")).toHaveText("commented line");
    await expect(panel).toHaveCount(0);

    // A fresh visit shows the badge without the panel ever opening.
    await page.reload();
    await expect(badge).toHaveText("1");
    await expect(panel).toHaveCount(0);
  });

  test("the hover and count icons are centred on the first line of a heading and a paragraph", async ({ page, context }) => {
    await newPage(page, context, uniqueEmail("cuj35-align"));
    await page.keyboard.type("# big heading", { delay: 20 });
    await page.keyboard.press("Enter");
    await page.keyboard.type("plain line", { delay: 20 });

    // Distance between the icon's centre and the centre of the first character's rect.
    const offset = async (text: string, icon: Locator): Promise<number> => {
      const line = await blocks(page, text).locator(".bn-inline-content").evaluate((element) => {
        const node = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode();
        if (!node) return Number.NaN;
        const range = document.createRange();
        range.setStart(node, 0);
        range.setEnd(node, 1);
        const rect = range.getBoundingClientRect();
        return rect.top + rect.height / 2;
      });
      const box = await icon.boundingBox();
      return Math.abs((box?.y ?? Number.NaN) + (box?.height ?? 0) / 2 - line);
    };

    const hover = page.getByRole("button", { name: "Comment on block" });
    for (const text of ["big heading", "plain line"]) {
      await blocks(page, text).locator(".bn-inline-content").hover();
      await expect.poll(() => offset(text, hover)).toBeLessThanOrEqual(2);
    }

    for (const text of ["big heading", "plain line"]) {
      await openHandleMenu(page, text);
      await page.getByRole("menuitem", { name: /Comment/ }).click();
      const composer = page.getByTestId("inline-composer");
      await composer.getByRole("textbox", { name: "Add a comment" }).fill(`about ${text}`);
      await composer.getByRole("button", { name: "Comment", exact: true }).click();
      await expect(page.getByTestId("thread-popover")).toContainText(`about ${text}`);
      await expect(page.getByRole("complementary", { name: "Comments" })).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("thread-popover")).toHaveCount(0);
    }
    const badges = page.locator(".page-body [data-comment-count]");
    await expect(badges).toHaveCount(2);
    await expect.poll(() => offset("big heading", badges.first())).toBeLessThanOrEqual(2);
    await expect.poll(() => offset("plain line", badges.last())).toBeLessThanOrEqual(2);
  });

  test("selecting text shows a toolbar with Comment and no alignment buttons", async ({ page, context }) => {
    await newPage(page, context, uniqueEmail("cuj35-toolbar"));
    await page.keyboard.type("select me", { delay: 20 });
    await blocks(page, "select me").locator(".bn-inline-content").selectText();
    const comment = page.getByRole("button", { name: "Comment", exact: true }).and(page.locator(".selection-toolbar__comment"));
    await expect(comment).toBeVisible();
    await expect(page.getByRole("button", { name: /Align left|Align text left/i })).toHaveCount(0);
    await comment.click();
    await expect(page.getByTestId("inline-composer")).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Comments" })).toHaveCount(0);
  });

  test("another viewer's presence does not move the body", async ({ page, context, browser }) => {
    await page.setViewportSize({ width: 1300, height: 850 });
    const who = await signIn(context, { email: uniqueEmail("cuj35-presence"), name: "Chrome Tester" });
    const res = await context.request.post("/api/v1/workspaces", {
      headers: {
        Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
        "X-TN-Account": String(who.accountIndex),
        "X-TN-User": who.userId,
        "X-TN-Mutation-Id": randomUUID(),
      },
      data: { name: "Presence" },
    });
    const { slug } = ((await res.json()) as { workspace: { slug: string } }).workspace;
    await page.goto(`/u/${who.accountIndex}/w/${slug}`);
    await page.getByRole("button", { name: "New page in General", exact: true }).click();
    await expect(page).toHaveURL(/\/p\/[^/]+$/);
    await expect(page.getByLabel("Page title")).toBeFocused();
    await page.locator(".ProseMirror .bn-inline-content").first().click();
    await page.keyboard.type("steady line", { delay: 20 });
    const line = blocks(page, "steady line");
    const before = (await line.boundingBox())?.y;
    const other = await browser.newContext();
    try {
      const guest = uniqueEmail("cuj35-guest");
      await seedMember(context.request, { workspaceSlug: slug, email: guest, name: "Guest Viewer", role: "member" });
      const b = await signIn(other, { email: guest, name: "Guest Viewer" });
      const pageB = await other.newPage();
      await pageB.goto(page.url().replace(`/u/${who.accountIndex}/`, `/u/${b.accountIndex}/`));
      await expect(page.getByRole("list", { name: "People on this page" })).toBeVisible();
      expect((await line.boundingBox())?.y).toBe(before);
    } finally {
      await other.close();
    }
  });
});
