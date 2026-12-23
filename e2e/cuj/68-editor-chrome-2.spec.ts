import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const MOD = process.platform === "darwin" ? "Meta" : "Control";

async function seedDatabase(context: BrowserContext, user: SignedIn): Promise<string> {
  const headers = {
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
  };
  const tree = (await (await context.request.get(`/api/v1/workspaces/${user.workspaceId}/pages/tree`, { headers })).json()) as {
    teams: Array<{ id: string }>;
  };
  const res = await context.request.post(`/api/v1/workspaces/${user.workspaceId}/collections`, {
    headers: { ...headers, "X-TN-Mutation-Id": randomUUID() },
    data: { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Chrome peek" },
  });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { collection: { id: string } }).collection.id;
}

async function newPage(page: Page, context: BrowserContext, email: string): Promise<void> {
  await page.setViewportSize({ width: 1300, height: 850 });
  const who = await signIn(context, { email, name: "Chrome Tester" });
  await page.goto(`/u/${who.accountIndex}/w/${who.slug}`);
  await page.getByRole("button", { name: "New page", exact: true }).first().click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  await expect(page.getByLabel("Page title")).toBeFocused();
  await page.locator(".ProseMirror[contenteditable=true] .bn-inline-content").first().click();
  await expect(page.locator(".page-body .bn-editor")).toBeFocused();
}

const block = (page: Page, text: string): Locator =>
  page.locator('.page-body [data-node-type="blockContainer"]').filter({ hasText: text }).first();

const left = async (locator: Locator): Promise<number> =>
  locator.evaluate((el) => {
    const range = document.createRange();
    const text = [...el.childNodes].find((node) => node.nodeType === Node.TEXT_NODE);
    range.selectNodeContents(text ?? el);
    return range.getBoundingClientRect().left;
  });

test.describe("CUJ-68 editor chrome", () => {
  test("the handle menu opens beside a tinted block, and Escape returns the caret", async ({ page, context }) => {
    await newPage(page, context, uniqueEmail("cuj68-menu"));
    await page.keyboard.type("target line", { delay: 20 });
    await block(page, "target line").locator(".bn-inline-content").hover();
    await expect(page.locator(".bn-side-menu").getByRole("button", { name: "Comment" })).toHaveCount(0);
    const handle = page.locator('.bn-side-menu [data-test="dragHandle"]');
    expect(await handle.evaluate((el) => getComputedStyle(el.closest("button") ?? el).cursor)).toBe("grab");
    await expect(page.locator('.bn-side-menu [title^="Drag to move"]')).toHaveCount(1);
    await handle.click();

    const menu = page.locator(".bn-drag-handle-menu");
    await expect(menu).toBeVisible();
    await expect(page.locator(".block-menu-target")).toBeVisible();
    const menuBox = await menu.boundingBox();
    const textBox = await block(page, "target line").locator(".bn-inline-content").boundingBox();
    expect((menuBox?.x ?? 0) + (menuBox?.width ?? 0)).toBeLessThanOrEqual(textBox?.x ?? 0);
    const color = await left(menu.locator(".block-menu__label").filter({ hasText: /^Color$/ }));
    const duplicate = await left(menu.locator(".block-menu__label").filter({ hasText: "Duplicate" }));
    expect(Math.abs(color - duplicate)).toBeLessThanOrEqual(1);

    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(page.locator(".block-menu-target")).toHaveCount(0);
    await page.keyboard.type("zz");
    await expect(block(page, "target line")).toHaveText("target linezz");
  });

  test("Escape closes the handle menu while the focus is still on the handle", async ({ page, context }) => {
    await newPage(page, context, uniqueEmail("cuj68-early"));
    await page.keyboard.type("target line", { delay: 20 });
    await block(page, "target line").locator(".bn-inline-content").hover();
    const handle = page.locator(".bn-side-menu").getByTitle(/^Drag to move/);
    await handle.click();
    const menu = page.locator(".bn-drag-handle-menu");
    await expect(menu).toBeVisible();
    // Where the focus is for a moment after the click, before the menu takes it.
    await handle.focus();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await page.keyboard.type("zz");
    await expect(block(page, "target line")).toHaveText("target linezz");
  });

  test("Escape from the Color submenu does not move the caret behind an open menu", async ({ page, context }) => {
    await newPage(page, context, uniqueEmail("cuj68-sub"));
    await page.keyboard.type("target line", { delay: 20 });
    await block(page, "target line").locator(".bn-inline-content").hover();
    await page.locator('.bn-side-menu [data-test="dragHandle"]').click();
    const menu = page.locator(".bn-drag-handle-menu");
    await menu.getByRole("menuitem", { name: "Color" }).hover();
    await expect(page.getByText("Background", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect
      .poll(() =>
        page.evaluate(() => {
          const open = document.querySelector(".bn-drag-handle-menu");
          return open === null || !document.activeElement?.closest(".bn-editor");
        }),
      )
      .toBe(true);
  });

  test("Cmd+Shift+M comments on the caret's block", async ({ page, context }) => {
    await newPage(page, context, uniqueEmail("cuj68-key"));
    await page.keyboard.type("first line", { delay: 20 });
    await page.keyboard.press("Enter");
    await page.keyboard.type("keyboard comment", { delay: 20 });
    await page.keyboard.press(`${MOD}+Shift+M`);
    const panel = page.getByRole("complementary", { name: "Comments" });
    const composer = page.getByRole("dialog", { name: "New comment" });
    await expect(composer.getByRole("textbox")).toBeFocused();
    // A posted thread quotes the block it is anchored to.
    await page.keyboard.type("note");
    await page.keyboard.press("Enter");
    await expect(composer).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Comments", exact: true }).click();
    await expect(panel).toContainText("keyboard comment");
    await expect(panel).not.toContainText("first line");
  });

  test("the handle menu's tint is drawn above the row peek", async ({ page, context }) => {
    await page.setViewportSize({ width: 1300, height: 850 });
    const user = await signIn(context, { email: uniqueEmail("cuj68-peek"), name: "Chrome Tester" });
    const collectionId = await seedDatabase(context, user);
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${collectionId}`);
    await page.getByRole("button", { name: "New", exact: true }).click();
    const peek = page.getByRole("complementary", { name: "Row peek" });
    await expect(peek.getByLabel("Row title")).toBeFocused({ timeout: 15_000 });
    const body = peek.locator('.bn-editor[contenteditable="true"]');
    await body.locator(".bn-inline-content").first().click();
    await page.keyboard.type("peek line", { delay: 20 });
    await body.getByText("peek line").hover();
    await page.locator('.bn-side-menu [data-test="dragHandle"]').click();
    await expect(page.locator(".bn-drag-handle-menu")).toBeVisible();
    await expect(page.locator(".block-menu-target")).toBeVisible();
    // The tint ignores the pointer, so let it be hit for this one check of what is drawn on top.
    const onTop = await page.locator(".block-menu-target").evaluate((tint: HTMLElement) => {
      tint.style.pointerEvents = "auto";
      const { left, top, width, height } = tint.getBoundingClientRect();
      const hit = document.elementFromPoint(left + width / 2, top + height / 2);
      tint.style.pointerEvents = "";
      return hit === tint;
    });
    expect(onTop).toBe(true);
  });
});
