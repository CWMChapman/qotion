// CUJ-4 views on a fresh database, two accounts. Not repeated here (already in e2e/cuj): view creation and board
// drag live (04), AND/OR + relative-date rules and /linked independence (05), calendar time-of-day/No date/date
// property switch and short-column drop (54), tab rename/overflow/search (30), new-row title typing (31).
import { randomUUID } from "node:crypto";
import { type Page, test } from "@playwright/test";
import { type Team, addView, bundle, column, day, def, expect, open, opt, post, rows, selectView, team, titleTexts, titles } from "./cuj04-helpers.ts";

test.use({ viewport: { width: 1400, height: 900 }, timezoneId: "UTC" });
test.setTimeout(240_000);

const MONTH = new Date().toISOString().slice(0, 7);
const iso = (n: number): string => `${MONTH}-${String(n).padStart(2, "0")}`;
const TODAY = Number(new Date().toISOString().slice(8, 10));

/** A database made through the UI by A, with Kind (select), Stage (status), Due, Pts, Note and four rows. */
async function seed(t: Team): Promise<string> {
  const page = t.a.page;
  await page.goto(`/u/${t.a.user.accountIndex}/w/${t.slug}`);
  await page.getByRole("button", { name: "New page in General" }).click();
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible();
  await editor.click();
  await page.keyboard.type("/database");
  const made = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/collections") && r.ok());
  await page.getByRole("option", { name: /Full-page database/i }).first().click();
  const db = ((await (await made).json()) as { collection: { id: string } }).collection.id;
  const base = `/api/v1/workspaces/${t.workspaceId}/collections/${db}`;
  const kinds = ["Blog", "Video"].map((name, i) => ({ id: randomUUID(), name, color: i === 0 ? "blue" : "red" }));
  await post(t.a, `${base}/properties`, { name: "Kind", type: "select", config: { options: kinds } });
  for (const [name, type] of [["Stage", "status"], ["Due", "date"], ["Pts", "number"], ["Note", "text"]]) {
    await post(t.a, `${base}/properties`, { name, type });
  }
  const { defs } = await bundle(t, db);
  const title = defs.find((d) => d.type === "title")?.id ?? "";
  const stage = def(defs, "Stage");
  const data: [string, string, number, number][] = [["Alpha", "Blog", 3, 5], ["Bravo", "Video", 9, 6], ["Charlie", "Blog", 7, 7], ["Delta", "Video", 1, 8]];
  for (const [name, kind, pts, d] of data) {
    await post(t.a, `${base}/rows`, {
      props: { [title]: [{ text: name }], [def(defs, "Kind").id]: opt(def(defs, "Kind"), kind), [def(defs, "Pts").id]: pts, [def(defs, "Due").id]: { start: iso(d) }, [stage.id]: stage.config.options?.[0]?.id },
    });
  }
  await open(t, t.a, db);
  // Columns for the API-made properties: show all through the UI.
  await settings(page, "Property visibility");
  await page.getByRole("button", { name: "Show all" }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".t-head .t-hname")).toHaveCount(6);
  await expect(titles(page)).toHaveCount(4);
  return db;
}

async function settings(page: Page, item: "Property visibility" | "Group" | "Filter" | "Sort"): Promise<void> {
  await page.locator(".view-tools").getByRole("button", { name: "More" }).click();
  await page.getByRole("dialog", { name: "View settings" }).getByRole("menuitem", { name: new RegExp(`^${item}`) }).click();
}

async function filterKind(page: Page, value: string): Promise<void> {
  await page.locator(".view-tools").getByRole("button", { name: "Filter" }).click();
  await page.getByRole("menuitem", { name: "Kind", exact: true }).click();
  await page.locator(".rules").getByRole("button", { name: "Option", exact: true }).click();
  await page.locator(".picker-menu").getByRole("menuitem", { name: value, exact: true }).click();
  await page.keyboard.press("Escape");
}

const headerNames = (page: Page) => page.locator(".t-head").first().locator(".t-hname");
const ptsWidth = async (page: Page): Promise<number> =>
  Math.round((await page.locator(".t-head").first().locator(".t-hcell").filter({ hasText: /^Pts$/ }).boundingBox())?.width ?? 0);

async function expectConfigured(page: Page, width: number): Promise<void> {
  await expect(page.locator(".t-group-head")).toHaveCount(1);
  await expect(page.locator(".t-group-head")).toContainText("Blog");
  await expect.poll(() => titleTexts(page)).toEqual(["Charlie", "Alpha"]);
  await expect(headerNames(page).filter({ hasText: /^Note$/ })).toHaveCount(0);
  await expect.poll(() => ptsWidth(page)).toBe(width);
  await expect.poll(async () => (await headerNames(page).allInnerTexts())[1]).toBe("Pts");
}

test("table config set in the UI (filter, sort, group, hidden, width, column order) reaches a second user live and persists", async ({ browser, page, context }) => {
  const t = await team(browser, page, context);
  try {
    const db = await seed(t);
    await open(t, t.b, db);
    await expect(titles(t.b.page)).toHaveCount(4);

    await filterKind(page, "Blog");
    await expect(titles(page)).toHaveCount(2);
    await page.locator(".view-tools").getByRole("button", { name: "Sort" }).click();
    await page.getByText("Add sort", { exact: true }).click();
    await page.getByRole("button", { name: "Sort property" }).click();
    await page.locator(".picker-menu").getByRole("menuitem", { name: "Pts", exact: true }).click();
    await page.getByRole("button", { name: "Sort direction" }).click();
    await page.locator(".picker-menu").getByRole("menuitem", { name: "Descending" }).click();
    await page.keyboard.press("Escape");
    await expect.poll(() => titleTexts(page)).toEqual(["Charlie", "Alpha"]);
    await settings(page, "Group");
    await page.getByRole("button", { name: "Group by property" }).click();
    await page.locator(".picker-menu").getByRole("menuitem", { name: "Kind", exact: true }).click();
    const hideEmpty = page.getByRole("dialog", { name: "View settings" }).getByRole("checkbox", { name: /hide empty/i }).or(page.getByRole("switch", { name: /hide empty/i }));
    await hideEmpty.first().click();
    await page.keyboard.press("Escape");
    await settings(page, "Property visibility");
    await page.getByRole("button", { name: "Hide Note", exact: true }).click();
    await page.keyboard.press("Escape");

    const header = page.locator(".t-head").first();
    const ptsCell = header.locator(".t-hcell").filter({ hasText: /^Pts$/ });
    const before = await ptsWidth(page);
    // Pts can start past the right edge of the table's sideways scroller; the pointer only reaches what is on screen.
    await ptsCell.locator(".t-resizer").scrollIntoViewIfNeeded();
    const grip = await ptsCell.locator(".t-resizer").boundingBox();
    if (grip === null) throw new Error("no resizer");
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(grip.x + grip.width / 2 - 70, grip.y + grip.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => ptsWidth(page)).toBeLessThan(before - 50);
    const width = await ptsWidth(page);
    const from = await ptsCell.boundingBox();
    const to = await header.locator(".t-hcell").nth(1).boundingBox();
    if (from === null || to === null) throw new Error("no header boxes");
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 5, to.y + to.height / 2, { steps: 10 });
    await page.mouse.up();
    await expectConfigured(page, width);

    await expect.soft(page.locator(".db-notice")).toHaveCount(0);
    await test.step("second user sees it live", () => expectConfigured(t.b.page, width));
    await test.step("owner reload", async () => { await page.reload(); await expectConfigured(page, width); });
    await test.step("second user reload", async () => { await t.b.page.reload(); await expectConfigured(t.b.page, width); });
    await test.step("another view is unaffected", async () => {
      await addView(page, "Table");
      await expect(titles(page)).toHaveCount(4);
      await expect(page.locator(".t-group-head")).toHaveCount(0);
    });
  } finally {
    await t.b.context.close();
  }
});

/** Types the title into the freshly made row/card, then waits until the server has it. */
async function nameNew(t: Team, db: string, title: string): Promise<void> {
  const input = t.a.page.getByRole("textbox", { name: "Row title" });
  await expect(input).toBeFocused();
  await input.fill(title);
  await input.press("Enter");
  await expect.poll(async () => (await rows(t, db)).some((r) => r.title === title)).toBe(true);
}

test("rows created inside a filtered table, a group, a board column and a calendar day take defaults and stay after reload", async ({ browser, page, context }) => {
  const t = await team(browser, page, context);
  try {
    const db = await seed(t);
    const { defs } = await bundle(t, db);
    const kind = def(defs, "Kind");
    const prop = async (title: string, name: string) => (await rows(t, db)).find((r) => r.title === title)?.props[def(defs, name).id];

    await test.step("filtered table", async () => {
      await filterKind(page, "Video");
      await expect(titles(page)).toHaveCount(2);
      await page.locator("button.t-new").click();
      await nameNew(t, db, "InFilter");
      expect(await prop("InFilter", "Kind")).toBe(opt(kind, "Video"));
      await page.reload();
      await expect(titles(page).filter({ hasText: "InFilter" })).toHaveCount(1);
    });
    await test.step("grouped table: New page in the Blog group", async () => {
      await addView(page, "Table");
      await settings(page, "Group");
      await page.getByRole("button", { name: "Group by property" }).click();
      await page.locator(".picker-menu").getByRole("menuitem", { name: "Kind", exact: true }).click();
      await page.keyboard.press("Escape");
      const group = page.locator(".t-group").filter({ has: page.locator(".t-group-head", { hasText: "Blog" }) });
      await group.locator("button.t-new").click();
      await nameNew(t, db, "InGroup");
      expect(await prop("InGroup", "Kind")).toBe(opt(kind, "Blog"));
      await expect(group.getByText("InGroup")).toBeVisible();
    });
    await test.step("board column", async () => {
      await addView(page, "Board");
      const second = def(defs, "Stage").config.options?.[1];
      if (second === undefined) throw new Error("no second status");
      await column(page, second.name).locator("button.b-new").click();
      await nameNew(t, db, "InColumn");
      expect(await prop("InColumn", "Stage")).toBe(second.id);
      await page.reload();
      await selectView(page, "Board");
      await expect(column(page, second.name).getByText("InColumn")).toBeVisible();
    });
    await test.step("calendar day, seen by the second user", async () => {
      await addView(page, "Calendar");
      await day(page, 20).hover();
      await day(page, 20).getByRole("button", { name: "New page on this day" }).click();
      await nameNew(t, db, "OnDay");
      expect(await prop("OnDay", "Due")).toEqual({ start: iso(20) });
      await open(t, t.b, db);
      await selectView(t.b.page, "Calendar");
      await expect(day(t.b.page, 20).locator(".cal-card")).toContainText("OnDay");
    });
  } finally {
    await t.b.context.close();
  }
});

test("a row created under a selected quick filter takes its value and is still in the view after reload", async ({ browser, page, context }) => {
  const t = await team(browser, page, context);
  try {
    const db = await seed(t);
    const { defs } = await bundle(t, db);
    await page.locator(".view-tools").getByRole("button", { name: "Filter" }).click();
    await page.keyboard.press("Escape");
    await page.locator(".filter-bar").getByRole("button", { name: "Quick filter" }).click();
    await page.locator(".popover").getByText("Kind", { exact: true }).click();
    await page.locator(".filter-bar").getByRole("button", { name: /^Kind/ }).click();
    await page.locator(".popover .menu-item", { hasText: "Video" }).click();
    await page.keyboard.press("Escape");
    await expect(page.locator(".popover")).toHaveCount(0);
    await expect(titles(page)).toHaveCount(2);
    const created = page.waitForResponse((r) => r.request().method() === "POST" && /\/rows$/.test(r.url()), { timeout: 30_000 });
    await page.locator("button.t-new").click();
    const made201 = await created;
    expect(made201.status(), "create row under quick filter").toBeLessThan(300);
    const sent = made201.request().postDataJSON() as { props?: Record<string, unknown> };
    expect.soft(sent.props?.[def(defs, "Kind").id], "the New page request carries the selected quick-filter value").toBe(opt(def(defs, "Kind"), "Video"));
    await nameNew(t, db, "InQuick");
    const made = (await rows(t, db)).find((r) => r.title === "InQuick");
    expect(made?.props[def(defs, "Kind").id], "Kind of the row made under quick filter Kind=Video").toBe(opt(def(defs, "Kind"), "Video"));
  } finally {
    await t.b.context.close();
  }
});

test("board and calendar drags persist across reload and show live to the second user", async ({ browser, page, context }) => {
  const t = await team(browser, page, context);
  try {
    const db = await seed(t);
    const { defs } = await bundle(t, db);
    await addView(page, "Board");
    const options = def(defs, "Stage").config.options ?? [];
    const last = options.at(-1);
    if (last === undefined) throw new Error("no status options");
    await expect.poll(async () => (await bundle(t, db)).views.length).toBe(2);
    await open(t, t.b, db);
    await selectView(t.b.page, "Board");
    await page.locator(".b-card", { hasText: "Bravo" }).dragTo(column(page, last.name));
    await expect(column(page, last.name).getByText("Bravo")).toBeVisible();
    await expect(column(t.b.page, last.name).getByText("Bravo")).toBeVisible();
    await page.reload();
    await selectView(page, "Board");
    await expect(column(page, last.name).getByText("Bravo")).toBeVisible();

    await addView(page, "Calendar");
    await expect.poll(async () => (await bundle(t, db)).views.length).toBe(3);
    await t.b.page.reload();
    await selectView(t.b.page, "Calendar");
    const to = TODAY === 15 ? 16 : 15;
    await page.locator(".cal-card", { hasText: "Alpha" }).dragTo(day(page, to));
    await expect(day(page, to).locator(".cal-card")).toContainText("Alpha");
    await expect(day(t.b.page, to).locator(".cal-card")).toContainText("Alpha");
    await page.reload();
    await selectView(page, "Calendar");
    await expect(day(page, to).locator(".cal-card")).toContainText("Alpha");
  } finally {
    await t.b.context.close();
  }
});

test("a property reordered in View settings (Alt+Down on its handle) changes the table's column order and reaches a second user", async ({ browser, page, context }) => {
  const t = await team(browser, page, context);
  try {
    const db = await seed(t);
    await open(t, t.b, db);
    const before = await headerNames(page).allInnerTexts();
    const moved = before[1] ?? "";
    await settings(page, "Property visibility");
    await page.getByRole("button", { name: `Reorder ${moved}` }).focus();
    await page.keyboard.press("Alt+ArrowDown");
    await page.keyboard.press("Escape");
    const after = [before[0], before[2], before[1], ...before.slice(3)];
    await expect.poll(() => headerNames(page).allInnerTexts()).toEqual(after);
    await expect.poll(() => headerNames(t.b.page).allInnerTexts()).toEqual(after);
  } finally {
    await t.b.context.close();
  }
});

test("a view reordered on desktop tabs reaches a second user live and persists", async ({ browser, page, context }) => {
  const t = await team(browser, page, context);
  try {
    const db = await seed(t);
    await addView(page, "Board");
    await open(t, t.b, db);
    await expect(page.getByRole("tab")).toHaveText(["Table", "Board"]);
    await expect(t.b.page.getByRole("tab")).toHaveText(["Table", "Board"]);

    const firstBox = await page.getByRole("tab", { name: "Table", exact: true }).boundingBox();
    const boardBox = await page.getByRole("tab", { name: "Board", exact: true }).boundingBox();
    if (firstBox === null || boardBox === null) throw new Error("missing tab boxes");
    const moved = page.waitForResponse((r) => r.request().method() === "POST" && /\/views\/.*\/move$/.test(r.url()) && r.ok());
    await page.mouse.move(boardBox.x + boardBox.width / 2, boardBox.y + boardBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(firstBox.x + 4, firstBox.y + firstBox.height / 2, { steps: 8 });
    await page.mouse.up();
    await moved;

    await expect(page.getByRole("tab")).toHaveText(["Board", "Table"]);
    await expect(t.b.page.getByRole("tab")).toHaveText(["Board", "Table"]);
    await page.reload();
    await t.b.page.reload();
    await expect(page.getByRole("tab")).toHaveText(["Board", "Table"]);
    await expect(t.b.page.getByRole("tab")).toHaveText(["Board", "Table"]);
  } finally {
    await t.b.context.close();
  }
});
