// CUJ-110: inline comments and the thread popover.
import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  addMember,
  bodyOf,
  closePopover,
  commentOn,
  commentsButton,
  expectPanelClosed,
  headersOf,
  highlighted,
  highlights,
  newPage,
  newSpace,
  pagePathOf,
  panelOf,
  popoverOf,
  sendComposer,
  textRect,
  threadsOf,
  writeLines,
  type Space,
} from "../helpers/commentFlows.ts";
import { blockHandle } from "../helpers/editor.ts";

test.use({ viewport: { width: 1920, height: 900 } });

const LINK = /\/u\/\d+\/w\/[^/]+\/p\/[^?]+\?thread=[^&]+&comment=[^&#]+$/;

const badge = (page: Page, count: number): Locator => page.getByRole("button", { name: `Open comments (${count})` });

async function menuLabels(page: Page, popover: Locator, nth = 0): Promise<string[]> {
  await popover.getByRole("button", { name: "Comment actions" }).nth(nth).click();
  await expect(page.getByRole("menuitem").first()).toBeVisible();
  const labels = await page.getByRole("menuitem").allInnerTexts();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem")).toHaveCount(0);
  return labels.map((label) => label.trim()).sort();
}

test("CUJ-110: post, reload, live collaborator, resolve and reopen", async ({ page, browser }) => {
  const space = await newSpace(page);
  const pageId = await newPage(space, ["alpha bravo charlie delta echo"]);
  const other = await addMember(browser, space, { name: "Wanda Watcher" });
  await other.page.goto(pagePathOf(space, other, pageId));
  await expect(bodyOf(other.page)).toContainText("charlie");

  await commentOn(bodyOf(page), "bravo", "about bravo");
  await expect(highlights(page)).toHaveText("bravo");
  await expect(badge(page, 1)).toBeVisible();
  await expect(highlights(other.page)).toHaveText("bravo");
  await expect(badge(other.page, 1)).toBeVisible();

  await page.reload();
  await expect(highlights(page)).toHaveText("bravo", { timeout: 15_000 });
  await expect(badge(page, 1)).toBeVisible();
  await expectPanelClosed(page);

  await badge(page, 1).click();
  await popoverOf(page).getByRole("button", { name: "Resolve thread" }).click();
  await expect(popoverOf(page)).toHaveCount(0);
  await expect(highlights(page)).toHaveCount(0);
  await expect(badge(page, 1)).toHaveCount(0);
  await expect(highlights(other.page)).toHaveCount(0);

  await commentsButton(page).click();
  await panelOf(page).getByRole("tab", { name: "Resolved" }).click();
  await panelOf(page).getByRole("button", { name: "Reopen thread" }).click();
  await expect(highlights(page)).toHaveText("bravo");
  await expect(badge(page, 1)).toBeVisible();
  await expect(highlights(other.page)).toHaveText("bravo");
  await other.context.close();
});

test("CUJ-110: handle menu and shortcut make block threads; the side menu has no Comment button", async ({ page }) => {
  const space = await newSpace(page);
  const pageId = await newPage(space, ["first whole block", "second whole block"]);
  const text = bodyOf(page).locator(".bn-inline-content", { hasText: "first whole block" });
  await text.hover();
  await expect(blockHandle(page)).toBeVisible();
  await expect(page.locator(".bn-side-menu").getByRole("button", { name: /comment/i })).toHaveCount(0);
  await blockHandle(page).click();
  await page.getByRole("menuitem", { name: /^Comment/ }).click();
  await sendComposer(page, "from the handle");
  await expect(highlights(page)).toHaveText(["first whole block"]);
  await closePopover(page);

  const second = await textRect(bodyOf(page), "second whole block");
  await page.mouse.click(second.x + second.width / 2, second.y + second.height / 2);
  await page.keyboard.press("ControlOrMeta+Shift+M");
  await sendComposer(page, "from the shortcut");
  await expect(highlights(page)).toHaveText(["first whole block", "second whole block"]);
  await closePopover(page);
  expect((await threadsOf(space.owner, pageId)).map((thread) => thread.anchor?.kind)).toEqual(["block", "block"]);
  await expectPanelClosed(page);
});

async function newRow(space: Space): Promise<void> {
  const { page, context, user } = space.owner;
  await page.goto(`/u/${user.accountIndex}/w/${space.slug}`);
  const tree = (await (await context.request.get(`/api/v1/workspaces/${space.workspaceId}/pages/tree`, { headers: headersOf(user) })).json()) as {
    teams: Array<{ id: string }>;
  };
  const res = await context.request.post(`/api/v1/workspaces/${space.workspaceId}/collections`, {
    headers: headersOf(user),
    data: { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: `Base ${randomUUID().slice(0, 4)}` },
  });
  expect(res.ok()).toBe(true);
  const { collection } = (await res.json()) as { collection: { id: string } };
  await page.goto(pagePathOf(space, space.owner, collection.id));
  await page.getByRole("button", { name: "New", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Row peek" }).getByLabel("Row title")).toBeFocused();
}

/** Two threads in the first paragraph and one in the second. */
async function threeThreads(body: Locator): Promise<void> {
  await writeLines(body, ["alpha bravo charlie delta", "echo foxtrot golf"]);
  await commentOn(body, "bravo", "one on bravo");
  await commentOn(body, "delta", "two on delta");
  await commentOn(body, "foxtrot", "three on foxtrot");
}

/** The icon and the highlight each open only their threads, beside the text, with the panel shut. */
async function checkPopover(page: Page, body: Locator): Promise<void> {
  const popover = popoverOf(page);
  const icon = badge(page, 2);
  await icon.click();
  await expect(popover).toHaveAttribute("role", "dialog");
  await expect(popover.getByRole("region", { name: "Comment thread" })).toHaveCount(2);
  await expect(popover).toContainText("one on bravo");
  await expect(popover).toContainText("two on delta");
  await expect(popover).not.toContainText("three on foxtrot");
  await expectPanelClosed(page);

  const column = await body.evaluate((editor) => editor.getBoundingClientRect().right - parseFloat(getComputedStyle(editor).paddingRight));
  const line = await textRect(body, "alpha");
  await expect(async () => {
    const box = (await popover.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(column);
    expect(Math.abs(box.y - line.y)).toBeLessThanOrEqual(16);
  }).toPass({ timeout: 5_000 });

  const first = popover.getByRole("region", { name: "Comment thread" }).first();
  await first.getByRole("textbox", { name: "Reply" }).fill("a popover reply");
  await first.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(first).toContainText("a popover reply");
  await expectPanelClosed(page);
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);
  await expect(icon).toBeFocused();

  await highlights(page).filter({ hasText: "foxtrot" }).click();
  await expect(popover).toContainText("three on foxtrot");
  await expect(popover).not.toContainText("one on bravo");
  await expectPanelClosed(page);
  await closePopover(page);
}

test("CUJ-110: popover from icon and highlight, on a full page", async ({ page }) => {
  const space = await newSpace(page);
  await newPage(space, []);
  await threeThreads(bodyOf(page));
  await checkPopover(page, bodyOf(page));

  // Too narrow for the margin: below the line.
  await page.setViewportSize({ width: 900, height: 800 });
  await badge(page, 2).click();
  const line = await textRect(bodyOf(page), "alpha");
  await expect(async () => {
    expect((await popoverOf(page).boundingBox())!.y).toBeGreaterThanOrEqual(line.y + line.height);
  }).toPass({ timeout: 5_000 });
  await closePopover(page);
});

test("CUJ-110: the same popover in the row peek", async ({ page }) => {
  const space = await newSpace(page);
  await newRow(space);
  const peek = page.getByRole("complementary", { name: "Row peek" });
  const body = peek.locator('.bn-editor[contenteditable="true"]');
  await threeThreads(body);
  const popover = popoverOf(page);
  await badge(page, 2).click();
  await expect(popover.getByRole("region", { name: "Comment thread" })).toHaveCount(2);
  await expect(popover).not.toContainText("three on foxtrot");
  await expect(panelOf(page)).toHaveCount(0);
  const first = popover.getByRole("region", { name: "Comment thread" }).first();
  await first.getByRole("textbox", { name: "Reply" }).fill("a peek reply");
  await first.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(first).toContainText("a peek reply");
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);
  await expect(peek).toBeVisible();
  await expect(badge(page, 2)).toBeFocused();
  await highlights(page).filter({ hasText: "foxtrot" }).click();
  await expect(popover).toContainText("three on foxtrot");
  await expect(popover).not.toContainText("one on bravo");
  await expect(panelOf(page)).toHaveCount(0);
  await closePopover(page);
});

test("CUJ-110: menu by role, copy link, deep link and resolve from the menu", async ({ page, context, browser }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const space = await newSpace(page);
  // Blank lines above, so that following the link has to scroll to the commented line. Blank, not typed text: a
  // flood of keystrokes trips the collab socket's rate limit.
  const gap = Array<string>(30).fill("");
  const pageId = await newPage(space, ["top of the page", ...gap, "alpha bravo charlie delta", "echo foxtrot golf"]);
  await commentOn(bodyOf(page), "bravo", "by the owner");
  await commentOn(bodyOf(page), "foxtrot", "another thread");

  const member = await addMember(browser, space, { name: "Max Member" });
  const admin = await addMember(browser, space, { name: "Ada Admin", role: "admin" });
  for (const [who, labels] of [
    [member, ["Copy link", "Resolve thread"]],
    [admin, ["Copy link", "Delete", "Resolve thread"]],
  ] as const) {
    await who.page.goto(pagePathOf(space, who, pageId));
    await highlights(who.page).filter({ hasText: "bravo" }).click();
    await expect(popoverOf(who.page)).toContainText("by the owner");
    await expect.poll(() => menuLabels(who.page, popoverOf(who.page))).toEqual(labels);
    await who.context.close();
  }

  await highlights(page).filter({ hasText: "bravo" }).click();
  expect(await menuLabels(page, popoverOf(page))).toEqual(["Copy link", "Delete", "Edit", "Resolve thread"]);
  await popoverOf(page).getByRole("button", { name: "Comment actions" }).click();
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect(page.getByText("Link copied")).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(LINK);
  await closePopover(page);

  // Closed first: its caret, shown in the new tab, would split the highlight in two.
  await page.close();
  const fresh = await context.newPage();
  await fresh.setViewportSize({ width: 1300, height: 500 });
  await fresh.goto(link);
  const popover = popoverOf(fresh);
  await expect(popover).toContainText("by the owner", { timeout: 15_000 });
  await expect(popover.getByRole("region", { name: "Comment thread" })).toHaveCount(1);
  await expect(popover.locator(".comments-item--flash")).toHaveCount(1);
  await expect(highlights(fresh).filter({ hasText: "bravo" })).toBeInViewport();
  await expect(bodyOf(fresh).getByText("top of the page", { exact: true })).not.toBeInViewport();
  await expectPanelClosed(fresh);
  await closePopover(fresh);
  await expect(fresh).toHaveURL(new RegExp(`/p/${pageId}$`));

  await highlights(fresh).filter({ hasText: "bravo" }).click();
  await popover.getByRole("button", { name: "Comment actions" }).click();
  await fresh.getByRole("menuitem", { name: "Resolve thread" }).click();
  await expect(popover).toHaveCount(0);
  await expect.poll(() => highlighted(fresh)).toBe("foxtrot");
  await expect(badge(fresh, 1)).toHaveCount(1);

  await fresh.goto(link);
  await expect(panelOf(fresh).getByRole("tab", { name: "Resolved" })).toHaveAttribute("aria-selected", "true", { timeout: 15_000 });
  await expect(panelOf(fresh)).toContainText("by the owner");
  await expect(popover).toHaveCount(0);
});
