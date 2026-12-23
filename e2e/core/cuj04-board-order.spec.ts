// CUJ-4 board: manual card order (desktop and phone), the remove-sorting question, card previews and view settings.
import { type Page, test } from "@playwright/test";
import { iphone14 } from "../helpers/mobile.ts";
import { type Team, addView, bundle, cardTitles, column, def, expect, longPress, open, opt, rows, selectView, taskDb, team, viewSettings } from "./cuj04-helpers.ts";

test.use({ timezoneId: "UTC" });
test.setTimeout(240_000);

const SEED: [string, string, number][] = [["T1", "Todo", 1], ["T2", "Todo", 2], ["T3", "Todo", 3], ["D1", "Doing", 4]];
const card = (page: Page, title: string) => page.locator(".b-card", { hasText: title });
/** Drops a card on the upper half of another one: before it. */
const dragBefore = (page: Page, title: string, over: string) => card(page, title).dragTo(card(page, over), { targetPosition: { x: 40, y: 4 } });
const todoOrder = async (t: Team, db: string): Promise<string[]> => (await rows(t, db)).map((r) => r.title);

async function previewLines(t: Team, db: string): Promise<string[] | undefined> {
  const all = (await rows(t, db)) as unknown as { title: string; preview?: { lines?: { text: string }[] } }[];
  return all.find((r) => r.title === "T1")?.preview?.lines?.map((l) => l.text);
}

async function board(t: Team): Promise<string> {
  const db = await taskDb(t, SEED);
  await addView(t.a.page, "Board");
  await expect.poll(async () => (await bundle(t, db)).views.length).toBe(2);
  await expect(cardTitles(t.a.page, "Todo")).toHaveText(["T1", "T2", "T3"]);
  return db;
}

test.describe("desktop", () => {
  test.use({ viewport: { width: 1400, height: 900 } });

  test("cards reorder and change column, persist, show live and undo", async ({ browser, page, context }) => {
    const t = await team(browser, page, context);
    try {
      const db = await board(t);
      await open(t, t.b, db);
      await selectView(t.b.page, "Board");

      await dragBefore(page, "T3", "T1");
      await expect(cardTitles(page, "Todo")).toHaveText(["T3", "T1", "T2"]);
      await expect(cardTitles(t.b.page, "Todo")).toHaveText(["T3", "T1", "T2"]);
      await expect.poll(() => todoOrder(t, db)).toEqual(["T3", "T1", "T2", "D1"]);

      await dragBefore(page, "T2", "D1");
      await expect(cardTitles(page, "Doing")).toHaveText(["T2", "D1"]);
      await expect(cardTitles(t.b.page, "Doing")).toHaveText(["T2", "D1"]);
      const status = def((await bundle(t, db)).defs, "Status");
      await expect.poll(async () => (await rows(t, db)).find((r) => r.title === "T2")?.props[status.id]).toBe(opt(status, "Doing"));

      await page.reload();
      await selectView(page, "Board");
      await expect(cardTitles(page, "Todo")).toHaveText(["T3", "T1"]);
      await expect(cardTitles(page, "Doing")).toHaveText(["T2", "D1"]);

      // The undo stack lives in the page, so redo the two moves after the reload before undoing them.
      await dragBefore(page, "T1", "T3");
      await expect(cardTitles(page, "Todo")).toHaveText(["T1", "T3"]);
      await dragBefore(page, "T3", "T2");
      await expect(cardTitles(page, "Doing")).toHaveText(["T3", "T2", "D1"]);
      await expect.poll(() => todoOrder(t, db)).toEqual(["T1", "T3", "T2", "D1"]);
      await page.keyboard.press("ControlOrMeta+z");
      await expect(cardTitles(page, "Todo")).toHaveText(["T1", "T3"]);
      await expect(cardTitles(page, "Doing")).toHaveText(["T2", "D1"]);
      await page.keyboard.press("ControlOrMeta+z");
      await expect(cardTitles(page, "Todo")).toHaveText(["T3", "T1"]);
      await expect(cardTitles(t.b.page, "Todo")).toHaveText(["T3", "T1"]);
      await expect(cardTitles(t.b.page, "Doing")).toHaveText(["T2", "D1"]);
    } finally {
      await t.b.context.close();
    }
  });

  test("reordering a sorted column asks to remove the sort", async ({ browser, page, context }) => {
    const t = await team(browser, page, context);
    try {
      const db = await board(t);
      await page.locator(".view-tools").getByRole("button", { name: "Sort" }).click();
      await page.getByText("Add sort", { exact: true }).click();
      await page.keyboard.press("Escape");
      const sorts = async () => (await bundle(t, db)).views.find((v) => v.type === "board")?.sorts.length;
      await expect.poll(sorts).toBe(1);

      await dragBefore(page, "T3", "T1");
      await expect(page.getByText("Would you like to remove sorting?")).toBeVisible();
      await page.getByRole("button", { name: "Don't remove" }).click();
      await expect(cardTitles(page, "Todo")).toHaveText(["T1", "T2", "T3"]);
      // A wrongly sent move could still be in flight: read the server only after a full reload.
      await page.reload();
      await selectView(page, "Board");
      await expect(cardTitles(page, "Todo")).toHaveText(["T1", "T2", "T3"]);
      expect(await sorts()).toBe(1);
      expect(await todoOrder(t, db)).toEqual(["T1", "T2", "T3", "D1"]);

      await dragBefore(page, "T3", "T1");
      await page.getByRole("button", { name: "Remove", exact: true }).click();
      await expect(cardTitles(page, "Todo")).toHaveText(["T3", "T1", "T2"]);
      await expect.poll(sorts).toBe(0);
      await expect.poll(() => todoOrder(t, db)).toEqual(["T3", "T1", "T2", "D1"]);
    } finally {
      await t.b.context.close();
    }
  });

  /** Types a to-do into the first card's page, through the peek, and returns once the server has acknowledged the body. */
  async function addTodo(page: Page): Promise<void> {
    let sent = 0;
    let acked = 0;
    page.on("websocket", (ws) => {
      if (!ws.url().includes("/collab")) return;
      // Frame: name length, name, message type (0 sync: 1 step2, 2 update; 8 sync status).
      ws.on("framesent", ({ payload }) => {
        const at = 1 + Number(payload[0]);
        if (typeof payload !== "string" && payload[at] === 0 && payload[at + 1] !== 0) sent += 1;
      });
      ws.on("framereceived", ({ payload }) => {
        if (typeof payload !== "string" && payload[1 + Number(payload[0])] === 8) acked += 1;
      });
    });
    await card(page, "T1").locator(".b-name").click();
    await page.locator('.peek .bn-editor[contenteditable="true"]').click();
    const before = sent;
    await page.keyboard.type("[] Buy milk");
    await expect.poll(() => sent > before && acked >= sent, { message: "body save sent and acknowledged", intervals: [50] }).toBe(true);
  }

  test("another member's card preview updates while the peek is still open", async ({ browser, page, context }) => {
    const t = await team(browser, page, context);
    try {
      const db = await board(t);
      await open(t, t.b, db);
      await selectView(t.b.page, "Board");
      await expect(cardTitles(t.b.page, "Todo")).toHaveText(["T1", "T2", "T3"]);
      await addTodo(page);
      // Nobody closes or reloads anything: the server's notice is what refreshes both boards.
      for (const viewer of [t.b.page, page]) {
        await expect(card(viewer, "T1").locator(".b-preview .b-line--todo")).toHaveText(["Buy milk"], { timeout: 40_000 });
      }
    } finally {
      await t.b.context.close();
    }
  });

  test("a card shows its page preview above the title, and the board view settings apply", async ({ browser, page, context }) => {
    const t = await team(browser, page, context);
    try {
      const db = await board(t);
      await addTodo(page);
      await expect.poll(() => previewLines(t, db), { timeout: 40_000 }).toEqual(["Buy milk"]);
      await page.reload();
      await selectView(page, "Board");
      const preview = card(page, "T1").locator(".b-preview");
      await expect(preview.locator(".b-line--todo")).toHaveText(["Buy milk"]);
      await expect(preview.getByRole("img", { name: "To do" })).toHaveCount(1);
      const body = await preview.boundingBox();
      const name = await card(page, "T1").locator(".b-name").boundingBox();
      expect(body?.y ?? Infinity, "preview above the title").toBeLessThan(name?.y ?? 0);

      const width = async () => Math.round((await column(page, "Todo").boundingBox())?.width ?? 0);
      expect(await width()).toBe(276);

      const settings = await viewSettings(page);
      await settings.getByRole("radio", { name: "None" }).click();
      await expect(page.locator(".b-preview")).toHaveCount(0);
      await settings.getByRole("radio", { name: /^Page content/ }).click();
      await expect(preview).toBeVisible();
      const sizes = settings.getByRole("group", { name: "Card size" });
      await sizes.getByRole("button", { name: "Small" }).click();
      await expect.poll(width).toBe(220);
      await sizes.getByRole("button", { name: "Large" }).click();
      await expect.poll(width).toBe(340);
    } finally {
      await t.b.context.close();
    }
  });

  test("Color columns off gives a neutral column", async ({ browser, page, context }) => {
    const t = await team(browser, page, context);
    try {
      await board(t);
      const background = () => column(page, "Todo").evaluate((el) => getComputedStyle(el).backgroundColor);
      const colored = await background();
      const toggle = (await viewSettings(page)).getByRole("switch", { name: "Color columns" });
      await expect(toggle).toHaveAttribute("aria-checked", "true");
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-checked", "false");
      await expect.poll(background, { timeout: 5_000 }).not.toBe(colored);
    } finally {
      await t.b.context.close();
    }
  });
});

test.describe("phone", () => {
  test.use(iphone14);

  test("a long press drags a card, and one that does not move opens the actions", async ({ browser, page, context }) => {
    const t = await team(browser, page, context);
    try {
      const db = await taskDb(t, SEED);
      await open(t, t.b, db);
      await addView(t.b.page, "Board");
      await expect.poll(async () => (await bundle(t, db)).views.length).toBe(2);
      await page.reload();
      await selectView(page, "Board");
      await expect(cardTitles(page, "Todo")).toHaveText(["T1", "T2", "T3"]);

      const first = await card(page, "T1").boundingBox();
      if (first === null) throw new Error("no first card");
      await longPress(page, card(page, "T3"), { x: first.x + first.width / 2, y: first.y + 6 });
      await expect(cardTitles(page, "Todo")).toHaveText(["T3", "T1", "T2"]);
      await expect.poll(() => todoOrder(t, db)).toEqual(["T3", "T1", "T2", "D1"]);

      await longPress(page, card(page, "T1"));
      await expect(page.getByRole("menuitem", { name: "Move to group…" })).toBeVisible();
      await expect(cardTitles(page, "Todo")).toHaveText(["T3", "T1", "T2"]);
    } finally {
      await t.b.context.close();
    }
  });
});
