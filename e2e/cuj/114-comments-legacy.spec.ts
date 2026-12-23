// Block anchors and the other ways in: legacy `blockId` threads, MCP
// `quote_text`, an invented quote, and the margin icon's alignment on every block type.
import { randomBytes } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { blockOf, iconOffset, listThreads, openNewPage, postThread, wordRect, type CommentedPage } from "../helpers/comments.ts";
import { bearerTransport, callTool, newClient, parseWorkspaces } from "../helpers/mcp.ts";

const LINE = "alpha bravo charlie delta echo";
/** A plain grey PNG, so the image block has a real height. */
function greyPng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 0, 0, 0, 0], 8);
  const pixels = Buffer.alloc((width + 1) * height, 0x88);
  for (let row = 0; row < height; row += 1) pixels[row * (width + 1)] = 0;
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
}

async function expectBlockHighlight(page: Page, id: string, text: string): Promise<void> {
  const block = page.locator(`.bn-editor [data-node-type="blockContainer"][data-id="${id}"]`);
  await expect(block.locator(".comment-range")).toHaveText(text);
}

async function writeLine(page: Page): Promise<CommentedPage> {
  const at = await openNewPage(page, "cuj114");
  await at.body.click();
  await page.keyboard.type(LINE);
  await expect(at.body).toContainText(LINE);
  return at;
}

/** Settings shows a new read-write token once. */
async function apiToken(page: Page, at: CommentedPage): Promise<string> {
  await page.goto(`/u/${at.user.accountIndex}/w/${at.user.slug}/settings/api-tokens`);
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "New token" }).click();
  await dialog.getByLabel("Name").fill("cuj114-api");
  await dialog.getByLabel("Access").selectOption("read_write");
  await dialog.locator("form").getByRole("button", { name: "Create token" }).click();
  const token = (await dialog.locator(".token-dialog__secret").textContent()) ?? "";
  expect(token).toMatch(/^tn_pat_/);
  await dialog.getByRole("button", { name: "Done" }).click();
  return token;
}

/** One block of each type; the empty line a list or quote leaves behind is reused by the next. */
async function writeEveryBlock(page: Page, at: CommentedPage): Promise<void> {
  const key = (name: string) => page.keyboard.press(name);
  const type = (text: string) => page.keyboard.type(text);
  await at.body.click();
  await type("Plain paragraph");
  await key("Enter");
  for (const [mark, text] of [["# ", "Heading one"], ["## ", "Heading two"], ["### ", "Heading three"]] as const) {
    await type(mark + text);
    await key("Enter");
  }
  for (const [mark, text] of [["- ", "Bullet item"], ["1. ", "Numbered item"], ["[] ", "Todo item"], ["> ", "Toggle item"]] as const) {
    await type(mark + text);
    await key("Enter");
    await key("Enter");
  }
  await type('" Quoted words');
  await key("Enter");
  await expect(at.body.locator('[data-content-type="quote"]')).toHaveCount(1);
  await type("/code");
  await page.getByRole("option", { name: /^Code Code block/ }).click();
  await type("const code = 1;");
  // A third Enter leaves a code block.
  await key("Shift+Enter");
  const code = at.body.locator('[data-content-type="codeBlock"]');
  await expect(code).toContainText("const code = 1;");
  await at.body.locator(".bn-block-content").last().click();
  await type("/table");
  await page.getByRole("option", { name: /^Table Table with/ }).click();
  await type("Cell text");
  await at.body.locator(".bn-block-content").last().click();
  await type("/image");
  await page.getByRole("option", { name: /Image/i }).first().click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload image" }).click();
  await (await chooser).setFiles({ name: "box.png", mimeType: "image/png", buffer: greyPng(300, 200) });
  await expect.poll(() => at.body.locator("img").first().evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await at.body.locator(".bn-block-content").last().click();
  await type("/database");
  await page.getByRole("option", { name: /Database – inline/ }).click();
  await expect(at.body.getByRole("textbox", { name: "Database title" })).toBeFocused({ timeout: 15_000 });
  await type("Plans");
  await key("Enter");
}

const TYPES = [
  "paragraph", "heading1", "heading2", "heading3", "bulletListItem", "numberedListItem", "checkListItem",
  "toggleListItem", "quote", "codeBlock", "table", "image", "databaseView",
];

/** Block id of the first block of each type that has something in it. */
function blockIds(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const ids: Record<string, string> = {};
    for (const block of document.querySelectorAll('.bn-editor [data-node-type="blockContainer"][data-id]')) {
      const content = block.querySelector(".bn-block-content")!;
      let type = content.getAttribute("data-content-type")!;
      if (type === "heading") type += content.getAttribute("data-level") ?? "1";
      const empty = (content.textContent ?? "").trim() === "" && !["image", "databaseView"].includes(type);
      if (!empty) ids[type] ??= block.getAttribute("data-id")!;
    }
    return ids;
  });
}

const iconOf = (page: Page, id: string): Locator => page.locator(`.comment-badges__badge[data-block-id="${id}"]`);

async function expectCentred(page: Page, ids: Record<string, string>, types: string[]): Promise<void> {
  for (const type of types) {
    const id = ids[type]!;
    await iconOf(page, id).scrollIntoViewIfNeeded();
    await expect.poll(() => iconOffset(iconOf(page, id), id), { message: type }).toBeLessThanOrEqual(2);
  }
}

test.describe("CUJ-114 block anchors", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("A legacy blockId thread renders as a highlight of the whole block, also after a reload", async ({ page }) => {
    const at = await writeLine(page);
    const id = (await blockOf(page, LINE).getAttribute("data-id"))!;
    expect((await postThread(at, { blockId: id }, "legacy words")).ok()).toBe(true);
    await expectBlockHighlight(page, id, LINE);
    await expect(iconOf(page, id)).toHaveAttribute("data-comment-count", "1");
    await page.reload();
    await expectBlockHighlight(page, id, LINE);
    await iconOf(page, id).click();
    await expect(page.getByTestId("thread-popover")).toContainText("legacy words");
    await expect(page.getByRole("region", { name: "Comments panel" })).toHaveCount(0);
  });

  test("MCP quote_text highlights exactly that text; an invented quote over REST is rejected", async ({ page }) => {
    const at = await writeLine(page);
    const pageUrl = page.url();
    const client = newClient();
    await client.connect(bearerTransport(await apiToken(page, at)));
    parseWorkspaces(await callTool(client, "list_workspaces", {}));
    const text = `from the agent ${randomBytes(3).toString("hex")}`;
    await callTool(client, "create_comment", { page_id: at.pageId, body: text, quote_text: "charlie delta" });

    await page.goto(pageUrl);
    const mark = page.locator(".comment-range");
    await expect(mark).toHaveText("charlie delta");
    const from = await wordRect(page.locator(".bn-editor"), "charlie delta");
    expect(Math.abs((await mark.boundingBox())!.width - from.width)).toBeLessThanOrEqual(2);
    await mark.click();
    await expect(page.getByTestId("thread-popover")).toContainText(text);

    const [stored] = await listThreads(page, at);
    expect(stored?.anchor.kind).toBe("range");
    const { start, end } = stored!.anchor;
    const invented = await postThread(at, { anchor: { v: 1, kind: "range", start, end, quote: "never written" } }, "forged");
    expect(invented.status()).toBe(400);
    expect(await invented.text()).toContain("ANCHOR_QUOTE_MISMATCH");
    expect(await listThreads(page, at)).toHaveLength(1);
  });

  test("The margin icon is centred on the first line of every block type", async ({ page }) => {
    test.slow();
    const at = await openNewPage(page, "cuj114");
    await writeEveryBlock(page, at);
    await expect.poll(async () => Object.keys(await blockIds(page)).sort()).toEqual([...TYPES].sort());
    const ids = await blockIds(page);
    for (const type of TYPES) {
      const res = await postThread(at, { blockId: ids[type] }, `on ${type}`);
      expect(res.ok(), type).toBe(true);
    }
    await expect(page.locator(".comment-badges__badge[data-comment-count]")).toHaveCount(TYPES.length);
    await expectCentred(page, ids, TYPES);

    await page.setViewportSize({ width: 1280, height: 850 });
    await expectCentred(page, ids, ["paragraph", "heading1"]);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expectCentred(page, ids, ["paragraph", "heading1"]);
  });

  test("The hover icon of an H1 without a thread is centred on its line", async ({ page }) => {
    const at = await openNewPage(page, "cuj114");
    await at.body.click();
    await page.keyboard.type("# Heading one");
    const id = (await blockOf(page, "Heading one").getAttribute("data-id"))!;
    const line = await wordRect(at.body, "Heading");
    const hover = page.getByRole("button", { name: "Comment on block" });
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.mouse.move(line.x + 5, line.y + line.height / 2 - 1);
      await page.mouse.move(line.x + 6, line.y + line.height / 2);
      await expect(hover).toBeVisible();
      await expect.poll(() => iconOffset(hover, id)).toBeLessThanOrEqual(2);
    }
  });
});
