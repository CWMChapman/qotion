import { expect as baseExpect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { blockHandle } from "../helpers/editor.ts";
import { uniqueEmail } from "../helpers/ids.ts";

// Two live editors and a job queue: allow for a busy machine. The "Syncing" limits below stay explicit.
const expect = baseExpect.configure({ timeout: 20_000 });
const sidebar = (page: Page) => page.getByRole("navigation", { name: "Sidebar" });
const syncing = (page: Page) => page.getByText(/Syncing \d/);

async function setup(page: Page): Promise<string> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj79"), name: "Stress Tester" });
  const ws = `/u/${user.accountIndex}/w/${user.slug}`;
  await page.goto(ws);
  return ws;
}

async function newPage(page: Page, name: string): Promise<void> {
  await sidebar(page).getByRole("button", { name: "New page", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const saved = page.waitForResponse((res) => res.request().method() === "PATCH" && res.url().includes("/pages/") && res.ok());
  await page.getByLabel("Page title").fill(name);
  await saved;
  await page.locator(".bn-editor").click();
}

/** Delays every server message on /collab, so an edit is still unacknowledged when the page is left. */
async function slowCollabAcks(page: Page, ms: number): Promise<void> {
  await page.routeWebSocket(/\/collab/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((message) => server.send(message));
    server.onMessage((message) => setTimeout(() => ws.send(message), ms));
  });
}

test.describe("CUJ-79 sync stress", () => {
  test.describe.configure({ timeout: 120_000 });

  test("typing, Move to Trash, Trash, Undo leaves nothing syncing", async ({ page }) => {
    const ws = await setup(page);
    await newPage(page, "Stuck");
    await page.keyboard.type("typed right before the trash");
    await page.getByRole("button", { name: "Page actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    // Typing while the trash request is in flight is what the server refuses.
    await page.keyboard.type(" and more");
    await sidebar(page).getByRole("link", { name: "Trash" }).click();
    await expect(page).toHaveURL(`${ws}/trash`);
    await page.getByRole("status").getByRole("button", { name: "Undo" }).last().click();
    await expect(syncing(page)).toHaveCount(0, { timeout: 5_000 });
    await page.waitForTimeout(5_000);
    await expect(syncing(page)).toHaveCount(0);
  });

  test("Undo while staying on the trashed page leaves nothing syncing", async ({ page }) => {
    await setup(page);
    await newPage(page, "Stays");
    await page.keyboard.type("before");
    await page.getByRole("button", { name: "Page actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    await expect(page.getByRole("region", { name: "Trashed page notice" })).toBeVisible();
    await page.getByRole("status").getByRole("button", { name: "Undo" }).last().click();
    await expect(page.getByRole("region", { name: "Trashed page notice" })).toHaveCount(0);
    await expect(syncing(page)).toHaveCount(0, { timeout: 5_000 });
  });

  test("two tabs typing while one reloads logs no position errors", async ({ page, context }) => {
    await setup(page);
    await newPage(page, "Duet");
    await page.keyboard.type("first line");
    await page.keyboard.press("Enter");
    const other = await context.newPage();
    const errors: string[] = [];
    for (const tab of [page, other]) {
      tab.on("pageerror", (err) => errors.push(err.stack ?? err.message));
      tab.on("console", (msg) => {
        if (msg.type() === "error") errors.push(msg.text());
      });
    }
    await other.goto(page.url());
    await expect(other.locator(".bn-editor")).toContainText("first line");
    await other.locator(".bn-editor [data-content-type='paragraph']").first().click();
    await other.keyboard.press("End");
    for (let round = 0; round < 3; round += 1) {
      const mine = page.keyboard.type(`left ${round} words words\n`, { delay: 25 });
      const theirs = other.keyboard.type(` right ${round}`, { delay: 25 });
      await Promise.all([mine, theirs]);
      await other.reload();
      await page.keyboard.type("during reload\n", { delay: 20 });
      await expect(other.locator(".bn-editor")).toContainText("during reload");
      await other.locator(".bn-editor [data-content-type='paragraph']").first().click();
      await other.keyboard.press("End");
    }
    await expect(syncing(page)).toHaveCount(0, { timeout: 10_000 });
    expect(errors.filter((e) => /out of range/i.test(e))).toEqual([]);
  });

  // appw-sync-stuck: the left doc is replayed by a headless provider.
  test("leaving a page before the server acknowledged the edit leaves nothing syncing", async ({ page }) => {
    await slowCollabAcks(page, 1_500);
    await setup(page);
    await newPage(page, "Slow");
    // The delayed first sync must be over, or the keys are typed into an editor that is not editable yet.
    const editor = page.locator(".bn-editor");
    await expect(editor).toHaveAttribute("contenteditable", "true");
    await expect(syncing(page)).toHaveCount(0);
    await editor.click();
    await page.keyboard.type("unacked");
    await expect(editor).toContainText("unacked");
    await expect(syncing(page)).toBeVisible();
    await sidebar(page).getByRole("link", { name: "Home" }).click();
    await expect(syncing(page)).toHaveCount(0, { timeout: 10_000 });
  });

  test("deleting an inline database and undoing at once keeps it out of Trash", async ({ page, context }) => {
    const ws = await setup(page);
    await newPage(page, "Host");
    await page.keyboard.type("keep");
    await page.keyboard.press("Enter");
    await page.keyboard.type("/database");
    const created = page.waitForResponse((res) => res.request().method() === "POST" && res.url().includes("/collections") && res.ok());
    await page.getByRole("option", { name: /Database – inline/ }).click();
    await created;
    const block = page.locator(".database-view-block");
    await expect(block).toHaveCount(1);
    await block.hover();
    await blockHandle(page).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await expect(block).toHaveCount(0);
    // No response marks the removal reaching the sweep (store, then queued jobs, whose delay grows with load).
    // 2.5s is the minimum window to race: the 2s /collab store debounce, plus margin to queue the derive job.
    await page.waitForTimeout(2_500);
    await page.locator(".bn-editor").getByText("keep").click();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(block).toHaveCount(1);
    const trash = await context.newPage();
    await expect(async () => {
      await trash.goto(`${ws}/trash`);
      await expect(trash.locator(".trash-panel")).toContainText("Trash is empty.", { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
  });
});
