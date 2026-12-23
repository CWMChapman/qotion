// Page covers on desktop: add, change (gallery, upload, link), reposition, remove, share, read-only.
import { randomUUID } from "node:crypto";
import { deflateSync, crc32 } from "node:zlib";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";

// A cross-origin cover is fetched by the page itself, so the test can serve it.
test.use({ serviceWorkers: "block" });

/** A grey PNG much taller than the cover, so there is something to reposition. */
function tallPng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8);
  const pixels = Buffer.alloc((width + 1) * height, 0x80);
  for (let y = 0; y < height; y += 1) pixels[y * (width + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
}

const PNG = tallPng(200, 800);
const LINK = "https://covers.test/tall.png";

const cover = (page: Page) => page.locator(".page.mode-full > .page-cover");
const picture = (page: Page) => cover(page).locator("img");
const addCover = (page: Page) => page.getByRole("button", { name: "Add cover" });
const left = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())?.x;

async function newSharedPage(context: BrowserContext, page: Page): Promise<{ slug: string; url: string }> {
  const who = await signIn(context, { email: uniqueEmail("cuj181"), name: "Cover Owner" });
  const res = await context.request.post("/api/v1/workspaces", {
    headers: {
      Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
      "X-TN-Account": String(who.accountIndex),
      "X-TN-User": who.userId,
      "X-TN-Mutation-Id": randomUUID(),
    },
    data: { name: "Covers" },
  });
  const { slug } = ((await res.json()) as { workspace: { slug: string } }).workspace;
  await page.goto(`/u/${who.accountIndex}/w/${slug}`);
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  await expect(page.getByLabel("Page title")).toBeFocused();
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.ok());
  await page.getByLabel("Page title").fill("Covered");
  await saved;
  return { slug, url: page.url() };
}

/** Runs `action` and waits for the page write it causes. */
async function written(page: Page, action: () => Promise<unknown>): Promise<void> {
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && /\/(pages|rows)\/[^/]+$/.test(r.url()) && r.ok());
  await action();
  await saved;
}

type Box = { y: number; height: number } | null;

/** The icon sits across the cover's bottom edge. */
function expectAcross(icon: Box, box: Box): void {
  if (icon === null || box === null) throw new Error("no box");
  expect(icon.y).toBeLessThan(box.y + box.height);
  expect(icon.y + icon.height).toBeGreaterThan(box.y + box.height);
}

/** Adds an icon, which sits across the cover's bottom edge. */
async function expectIconOverlap(page: Page): Promise<void> {
  await page.locator(".page-header").hover();
  await page.getByRole("button", { name: "Add icon" }).click();
  await written(page, () => page.locator(".popover button").filter({ hasText: /\p{Extended_Pictographic}/u }).first().click());
  const box = await cover(page).boundingBox();
  const icon = await page.locator(".page-header__icon").boundingBox();
  expectAcross(icon, box);
}

/** A full-page database has no "Add cover" of its own, so the cover and icon are set over the API. */
async function expectDatabaseIconOverlap(page: Page, context: BrowserContext): Promise<void> {
  const pageId = new URL(page.url()).pathname.split("/").at(-1);
  const sent = page.waitForRequest((r) => r.url().endsWith(`/pages/${pageId}`) && r.method() === "GET");
  await page.reload();
  const request = await sent;
  const { "x-tn-account": account = "", "x-tn-user": user = "" } = await request.allHeaders();
  const res = await context.request.patch(request.url(), {
    headers: {
      Origin: new URL(page.url()).origin,
      "X-TN-Account": account,
      "X-TN-User": user,
      "X-TN-Mutation-Id": randomUUID(),
    },
    data: { icon: "\u{1F4D8}", cover: { v: 1, kind: "gallery", id: "ocean" } },
  });
  expect(res.ok()).toBe(true);
  await page.reload();
  await expect(cover(page)).toBeVisible();
  await expect(page.locator(".db-header-icon")).toBeVisible();
  const box = await cover(page).boundingBox();
  const icon = await page.locator(".db-header-icon").boundingBox();
  expectAcross(icon, box);
}

async function openPicker(page: Page, tab?: "Upload" | "Link"): Promise<void> {
  await cover(page).hover();
  await page.getByRole("button", { name: "Change cover" }).click();
  if (tab !== undefined) await page.getByRole("tab", { name: tab }).click();
}

test.describe("CUJ-181 page covers", () => {
  test("add, change, reposition and remove, kept across reloads and seen live by a member", async ({ page, context, browser }) => {
    await context.route(LINK, (route) => route.fulfill({ contentType: "image/png", body: PNG }));
    await context.route("https://covers.test/missing.png", (route) => route.fulfill({ status: 404, body: "" }));
    const { slug, url } = await newSharedPage(context, page);

    const other = await browser.newContext({ serviceWorkers: "block" });
    try {
      const email = uniqueEmail("cuj181-member");
      await seedMember(context.request, { workspaceSlug: slug, email, name: "Cover Member", role: "member" });
      await signIn(other, { email, name: "Cover Member" });
      const member = await other.newPage();
      await member.goto(url);
      await expect(member.getByLabel("Page title")).toHaveValue("Covered");

      const edges = async () => [await left(page, 'nav[aria-label="Breadcrumb"]'), await left(page, ".page-title"), await left(page, ".page-body .bn-inline-content")];
      await expect(page.locator(".page-body .bn-inline-content").first()).toBeVisible();
      const before = await edges();
      expect(before.every((x) => x !== undefined)).toBe(true);

      await page.locator(".page-header").hover();
      await written(page, () => addCover(page).click());
      await expect(cover(page).locator("[data-cover]")).toBeVisible();
      await expect(addCover(page)).toHaveCount(0);
      await expect(member.locator(".page-cover [data-cover]")).toBeVisible();
      expect(await edges()).toEqual(before);
      const box = await cover(page).boundingBox();
      const pane = await page.locator(".page.mode-full").boundingBox();
      expect(box?.width).toBe(pane?.width);
      await page.reload();
      await expect(cover(page).locator("[data-cover]")).toBeVisible();

      await expectIconOverlap(page);

      // Escape leaves the picker without a change.
      await openPicker(page);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("tab", { name: "Gallery" })).toHaveCount(0);
      await openPicker(page);
      await written(page, () => page.getByRole("button", { name: "Ocean" }).click());
      await expect(cover(page).locator('[data-cover="ocean"]')).toBeVisible();

      await openPicker(page, "Upload");
      await written(page, () => page.getByLabel("Cover image file").setInputFiles({ name: "tall.png", mimeType: "image/png", buffer: PNG }));
      await expect(picture(page)).toHaveAttribute("src", /\/api\/v1\/files\//);
      await expect.poll(() => picture(page).evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      await expect(member.locator(".page-cover img")).toHaveAttribute("src", /\/api\/v1\/files\//);

      await openPicker(page, "Link");
      await page.getByLabel("Image link").fill("https://covers.test/missing.png");
      await page.getByRole("button", { name: "Submit" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "Couldn't load image" })).toBeVisible();
      await expect(picture(page)).toHaveAttribute("src", /\/api\/v1\/files\//);
      await page.getByLabel("Image link").fill(LINK);
      await written(page, () => page.getByRole("button", { name: "Submit" }).click());
      await expect(picture(page)).toHaveAttribute("src", LINK);

      const position = () => picture(page).evaluate((el) => el.style.objectPosition);
      await expect.poll(() => picture(page).evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      const dragUp = async (): Promise<void> => {
        await cover(page).hover();
        await page.getByRole("button", { name: "Reposition" }).click();
        await expect(page.getByText("Drag image to reposition")).toBeVisible();
        const area = await cover(page).boundingBox();
        if (area === null) throw new Error("no cover box");
        await page.mouse.move(area.x + 100, area.y + area.height / 2);
        await page.mouse.down();
        await page.mouse.move(area.x + 100, area.y + 20, { steps: 5 });
        await page.mouse.up();
        await expect.poll(position).not.toBe("center 50%");
      };
      await dragUp();
      await page.getByRole("button", { name: "Cancel" }).click();
      await expect.poll(position).toBe("center 50%");
      await dragUp();
      const moved = await position();
      await written(page, () => page.getByRole("button", { name: "Save position" }).click());
      await page.reload();
      await expect.poll(position).toBe(moved);

      // Keys: an arrow moves 5%, Enter saves.
      await cover(page).hover();
      await page.getByRole("button", { name: "Reposition" }).click();
      const start = parseFloat(moved.split(" ")[1] ?? "0");
      await page.keyboard.press("ArrowUp");
      await written(page, () => page.keyboard.press("Enter"));
      await expect.poll(async () => parseFloat((await position()).split(" ")[1] ?? "0")).toBeCloseTo(start - 5, 1);

      await openPicker(page);
      await written(page, () => page.getByRole("button", { name: "Remove" }).click());
      await expect(cover(page)).toHaveCount(0);
      await expect(member.locator(".page-cover")).toHaveCount(0);
    } finally {
      await other.close();
    }
  });

  // v1 has no read-only role, so the server's answer is rewritten to one.
  test("a viewer sees the cover with no controls", async ({ page, context }) => {
    const { url } = await newSharedPage(context, page);
    const pageId = url.split("/").at(-1) ?? "";
    await page.locator(".page-header").hover();
    await written(page, () => addCover(page).click());
    await page.goto("about:blank");
    await page.route(`**/api/v1/workspaces/*/pages/${pageId}`, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...((await response.json()) as object), canEdit: false } });
    });
    await page.goto(url);
    await expect(page.getByLabel("Page title")).not.toBeEditable();
    await expect(cover(page)).toBeVisible();
    await expect(page.getByRole("button", { name: /Change cover|Reposition|Add cover/ })).toHaveCount(0);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("a row shows its cover in the peek and as a full page", async ({ page, context }) => {
    await newSharedPage(context, page);
    await page.getByRole("button", { name: "New page in General", exact: true }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("");
    await page.locator(".page-body .bn-editor").click();
    await page.keyboard.type("/database");
    await page.getByRole("option", { name: /Database.*full page/i }).first().click();
    await expect(page.locator(".database")).toBeVisible();
    await expectDatabaseIconOverlap(page, context);
    await page.getByRole("button", { name: "New", exact: true }).first().click();
    const peek = page.getByRole("complementary", { name: "Row peek" });
    const openRow = page.locator(".open-btn").first();
    if (!(await peek.isVisible().catch(() => false))) {
      await page.locator(".open-btn").first().waitFor({ state: "attached" });
      await openRow.click({ force: true });
    }
    await expect(peek).toBeVisible();
    await written(page, () => peek.getByLabel("Row title").fill("Row one"));
    await peek.getByRole("button", { name: /Open|Expand/ }).first().click();
    await expect(page.getByLabel("Page title")).toHaveValue("Row one");
    await page.locator(".page-header").hover();
    await written(page, () => addCover(page).click());
    await expect(cover(page)).toBeVisible();

    await page.goBack();
    if (!(await peek.isVisible().catch(() => false))) await openRow.click({ force: true });
    await expect(peek.locator(".page-cover [data-cover]")).toBeVisible();
    await peek.locator(".page-cover").hover();
    await peek.getByRole("button", { name: "Change cover" }).click();
    await written(page, () => page.getByRole("button", { name: "Night" }).click());
    await expect(peek.locator('.page-cover [data-cover="night"]')).toBeVisible();
  });
});
