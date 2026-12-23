// CUJ-111: page-level discussion under the properties or the title and the
// link to one of its comments.
import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  addMember,
  commentsButton,
  expectPanelClosed,
  headersOf,
  newPage,
  newSpace,
  pagePathOf,
  panelOf,
  type Space,
} from "../helpers/commentFlows.ts";

test.use({ viewport: { width: 1920, height: 900 } });

const ADD = "Add a comment";

const discussionOf = (root: Page | Locator): Locator => root.getByRole("region", { name: "Discussions" });
const threadsIn = (root: Locator): Locator => root.getByRole("region", { name: "Comment thread" });

async function postNew(discussion: Locator, text: string): Promise<void> {
  const page = discussion.page();
  const box = discussion.getByRole("textbox", { name: ADD });
  await box.fill(text);
  const saved = page.waitForResponse((res) => res.url().endsWith("/api/v1/comments/threads") && res.request().method() === "POST");
  await box.press("Enter");
  expect((await saved).ok()).toBe(true);
}

async function newDatabase(space: Space): Promise<string> {
  const { context, user } = space.owner;
  const tree = (await (await context.request.get(`/api/v1/workspaces/${space.workspaceId}/pages/tree`, { headers: headersOf(user) })).json()) as {
    teams: Array<{ id: string }>;
  };
  const res = await context.request.post(`/api/v1/workspaces/${space.workspaceId}/collections`, {
    headers: headersOf(user),
    data: { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: `Base ${randomUUID().slice(0, 4)}` },
  });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { collection: { id: string } }).collection.id;
}

test("CUJ-111: a row page discusses under its properties; a mention reaches the inbox; the peek shows it", async ({ page, browser }) => {
  const space = await newSpace(page);
  const mate = await addMember(browser, space, { name: "Tessa Teammate" });
  await mate.page.goto(`/u/${mate.user.accountIndex}/w/${space.slug}`);
  await expect(mate.page.getByRole("button", { name: "Inbox", exact: true })).toBeVisible();

  const collectionId = await newDatabase(space);
  await page.goto(pagePathOf(space, space.owner, collectionId));
  await page.getByRole("button", { name: "New", exact: true }).click();
  const peek = page.getByRole("complementary", { name: "Row peek" });
  await expect(peek.getByLabel("Row title")).toBeFocused();
  const rowId = new URL(page.url()).searchParams.get("peek")!;

  await page.goto(pagePathOf(space, space.owner, rowId));
  const discussion = discussionOf(page);
  await expect(discussion.getByRole("heading", { name: "Discussions" })).toBeVisible();
  await expect(discussion.getByRole("textbox", { name: ADD })).toBeVisible();
  await expect(threadsIn(discussion)).toHaveCount(0);
  // Below the properties, above the body.
  const properties = (await page.getByRole("button", { name: "Add a property" }).boundingBox())!;
  const body = (await page.locator(".page-body .bn-editor").boundingBox())!;
  const section = (await discussion.boundingBox())!;
  expect(section.y).toBeGreaterThan(properties.y);
  expect(section.y + section.height).toBeLessThanOrEqual(body.y);

  await postNew(discussion, "row discussion");
  await expect(threadsIn(discussion)).toHaveCount(1);
  await discussion.getByRole("button", { name: "Reply", exact: true }).click();
  const reply = discussion.getByRole("textbox", { name: "Reply" });
  await reply.pressSequentially("over to @Tess");
  await page.getByRole("option", { name: mate.name, exact: true }).click();
  await reply.press("Enter");
  await expect(threadsIn(discussion)).toContainText("over to");
  await expectPanelClosed(page);

  await mate.page.getByRole("button", { name: "Inbox, 1 unread" }).click();
  await mate.page.getByRole("button", { name: new RegExp("Olive Owner mentioned you") }).first().click();
  await expect(mate.page).toHaveURL(new RegExp(`/p/${rowId}\\?thread=`));
  const linked = discussionOf(mate.page).locator(".comments-thread--highlighted");
  await expect(linked).toContainText("row discussion");
  await expect(linked).toContainText("over to");
  await expect(linked).toBeInViewport();
  await expectPanelClosed(mate.page);
  await mate.context.close();

  await page.goto(pagePathOf(space, space.owner, collectionId));
  await page.goto(`${pagePathOf(space, space.owner, collectionId)}?peek=${rowId}`);
  const peeked = discussionOf(peek);
  await expect(threadsIn(peeked)).toContainText("row discussion", { timeout: 15_000 });
  await expect(peeked.getByRole("textbox", { name: ADD })).toBeVisible();
  await postNew(peeked, "from the peek");
  await expect(threadsIn(peeked)).toHaveCount(2);
});

test("CUJ-111: a normal page hides the section until Add comment; a copied link opens its thread", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const space = await newSpace(page);
  const pageId = await newPage(space, ["plain body line"]);
  const discussion = discussionOf(page);
  await expect(discussion).toHaveCount(0);
  await page.getByLabel("Page title").hover();
  await page.getByRole("button", { name: "Add comment", exact: true }).click();
  await expect(discussion.getByRole("textbox", { name: ADD })).toBeFocused();
  await postNew(discussion, "about the whole page");
  // Enough threads above that the linked one needs scrolling to.
  for (let i = 1; i <= 5; i++) await postNew(discussion, `filler ${i}`);
  await postNew(discussion, "the linked one");
  await expect(threadsIn(discussion)).toHaveCount(7);
  await expectPanelClosed(page);

  const target = threadsIn(discussion).filter({ hasText: "the linked one" });
  await target.getByRole("button", { name: "Comment actions" }).click();
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect(page.getByText("Link copied")).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(new RegExp(`/p/${pageId}\\?thread=[^&]+&comment=[^&#]+$`));

  await page.close();
  const fresh = await context.newPage();
  await fresh.setViewportSize({ width: 1300, height: 500 });
  await fresh.goto(link);
  const linked = discussionOf(fresh).locator(".comments-thread--highlighted");
  await expect(linked).toContainText("the linked one", { timeout: 15_000 });
  await expect(linked).toBeInViewport();
  await expect(linked.locator(".comments-item--flash")).toHaveCount(1);
  await expectPanelClosed(fresh);
  await expect(fresh.getByTestId("thread-popover")).toHaveCount(0);
  // The flash ends and the link is forgotten.
  await expect(linked).toHaveCount(0);
  await expect(fresh).toHaveURL(new RegExp(`/p/${pageId}$`));
  await commentsButton(fresh).click();
  await expect(panelOf(fresh)).toContainText("about the whole page");
});
