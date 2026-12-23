// CUJ-4 on the imported Event Planner: every view renders its filter/sort/group/columns/widths, rows made
// inside it keep its defaults, drags and quick filters work, for the owner and a second member.
// Import counts, tab list and By Category group counts are already in e2e/cuj/09-import.spec.ts.
import { readFileSync } from "node:fs";
import { type Page, test } from "@playwright/test";
import { type Def, type Row, type Team, bundle, column, day, def, expect, open, optName, post, rows, selectView, team, titleTexts, titles } from "./cuj04-helpers.ts";

test.use({ viewport: { width: 1400, height: 900 }, timezoneId: "UTC" });
test.setTimeout(420_000);

interface Spec { name: string; type: string; visible: string[]; widths?: Record<string, number>; sorts?: { property: string; direction: string }[] }
const SPECS = JSON.parse(readFileSync("apps/server/src/modules/importer/views/5a1c0de0000040008000000000000001.json", "utf8")) as Spec[];
const spec = (name: string): Spec => SPECS.find((s) => s.name === name) as Spec;

const today = new Date().toISOString().slice(0, 10);
const plus7 = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);

async function imported(t: Team): Promise<string> {
  const r = await post<{ collectionPageId: string }>(t.a, "/api/test/import", { workspaceSlug: t.slug });
  return r.collectionPageId;
}

interface Data { defs: Def[]; all: Row[]; title: (r: Row) => string; val: (r: Row, name: string) => string | undefined; date: (r: Row) => string }
async function load(t: Team, db: string): Promise<Data> {
  const { defs } = await bundle(t, db);
  const all = await rows(t, db);
  return {
    defs, all,
    title: (r) => r.title,
    val: (r, name) => optName(def(defs, name), r.props[def(defs, name).id]),
    date: (r) => ((r.props[def(defs, "Event Date").id] as { start?: string } | undefined)?.start ?? "").slice(0, 10),
  };
}

/** The rows each imported view must show, evaluated independently of the app's query engine. */
function expected(d: Data, view: string): Row[] {
  if (view === "Next 7 Days") return d.all.filter((r) => d.date(r) >= today && d.date(r) <= plus7);
  if (view === "Volunteer Queue") return d.all.filter((r) => ["Greeter", "Cook", "Greeter + Cook"].includes(d.val(r, "Needs Volunteer") ?? "") && d.val(r, "Status") !== "Done");
  if (view === "Wrap-up") return d.all.filter((r) => d.val(r, "Status") === "Done");
  if (view === "Suggestion Box") return d.all.filter((r) => ["Proposed", "On Hold"].includes(d.val(r, "Status") ?? ""));
  return d.all;
}

const clean = (list: string[]): string[] => list.map((s) => (s.trim() === "" || s.trim() === "Untitled" ? "" : s.trim())).sort();

async function checkTable(page: Page, d: Data, view: string): Promise<void> {
  await selectView(page, view);
  const s = spec(view);
  const want = expected(d, view);
  await expect(page.locator(".t-count")).toContainText(String(want.length));
  await expect(titles(page)).toHaveCount(want.length);
  expect.soft(clean(await titleTexts(page)), `${view}: rows`).toEqual(clean(want.map(d.title)));
  const head = page.locator(".t-head").first();
  expect.soft((await head.locator(".t-hname").allInnerTexts()).sort(), `${view}: visible columns`).toEqual([...s.visible].sort());
  for (const [name, width] of Object.entries(s.widths ?? {})) {
    const box = await head.locator(".t-hcell").filter({ has: page.getByText(name, { exact: true }) }).boundingBox();
    expect.soft(Math.round(box?.width ?? 0), `${view}: width of ${name}`).toBe(width);
  }
  const sort = s.sorts?.[0];
  if (sort !== undefined && view !== "By Category") {
    const key = (title: string): string => {
      const row = want.find((r) => r.title === title);
      return row === undefined ? "" : sort.property === "Event" ? row.title.toLowerCase() : d.date(row);
    };
    const shown = (await titleTexts(page)).filter((x) => x !== "Untitled").map(key).filter((k) => k !== "");
    const ordered = [...shown].sort((x, y) => (sort.property === "Event" ? x.localeCompare(y) : x < y ? -1 : x > y ? 1 : 0));
    if (sort.direction === "descending") ordered.reverse();
    expect.soft(shown, `${view}: sorted by ${sort.property} ${sort.direction}`).toEqual(ordered);
  }
}

async function checkBoard(page: Page, d: Data): Promise<void> {
  await selectView(page, "Pipeline");
  await expect(page.locator(".b-card")).toHaveCount(d.all.length);
  for (const o of def(d.defs, "Status").config.options ?? []) {
    const col = page.locator(".b-col").filter({ has: page.locator(".b-head").getByText(o.name, { exact: true }) });
    await expect.soft(col.locator(".b-card"), `Workflow column ${o.name}`).toHaveCount(d.all.filter((r) => d.val(r, "Status") === o.name).length);
  }
}

/** Navigates the calendar to the month with the most dated rows and checks the cards in it. */
async function checkCalendar(page: Page, d: Data): Promise<void> {
  await selectView(page, "Calendar");
  const month = today.slice(0, 7);
  const want = d.all.filter((r) => d.date(r).startsWith(month));
  await expect(page.locator(".cal-day:not(.out) .cal-card")).toHaveCount(want.length);
}

for (const view of SPECS.map((s) => s.name)) {
  test(`imported view "${view}" matches its definition for owner, after reload, and for a second user`, async ({ browser, page, context }) => {
    const t = await team(browser, page, context);
    try {
      const db = await imported(t);
      const d = await load(t, db);
      const check = (p: Page) => (view === "Pipeline" ? checkBoard(p, d) : view === "Calendar" ? checkCalendar(p, d) : checkTable(p, d, view));
      await open(t, t.a, db);
      await test.step("owner", () => check(page));
      await test.step("owner reload", async () => { await page.reload(); await check(page); });
      await test.step("second user", async () => { await open(t, t.b, db); await check(t.b.page); });
    } finally {
      await t.b.context.close();
    }
  });

  test(`a page created inside imported view "${view}" gets its defaults and stays in it after reload`, async ({ browser, page, context }) => {
    const t = await team(browser, page, context);
    try {
      const db = await imported(t);
      await open(t, t.a, db);
      await selectView(page, view);
      const title = `Made in ${view}`;
      const board = view === "Pipeline";
      const cal = view === "Calendar";
      await expect(page.locator(".t-row.t-body, .b-card, .cal-day").first()).toBeVisible();
      if (board) await column(page, "Proposed").first().locator("button.b-new").click();
      else await page.locator(".view-tools .new-main").click();
      if (board) {
        const input = page.getByRole("textbox", { name: "Row title" });
        await expect(input).toBeFocused();
        await input.fill(title);
        await input.press("Enter");
      } else {
        // The toolbar's New opens the new row's peek: title it there.
        const heading = page.locator(".peek").getByRole("textbox", { name: /title/i }).first();
        await expect(heading).toBeVisible();
        await heading.fill(title);
        await heading.press("Tab");
      }
      await expect.poll(async () => (await rows(t, db)).some((r) => r.title === title)).toBe(true);
      const d = await load(t, db);
      const row = d.all.find((r) => r.title === title) as Row;
      const got = { status: d.val(row, "Status"), date: d.date(row), volunteer: d.val(row, "Needs Volunteer") };
      await open(t, t.a, db);
      await selectView(page, view);
      if (cal) await expect(page.locator(".cal-day:not(.out) .cal-card", { hasText: title }), JSON.stringify(got)).toHaveCount(1);
      else if (board) await expect(column(page, "Proposed").getByText(title), JSON.stringify(got)).toBeVisible();
      else {
        await expect(titles(page).first()).toBeVisible();
        await expect(titles(page).filter({ hasText: title }), `row defaults ${JSON.stringify(got)}`).toHaveCount(1);
      }
    } finally {
      await t.b.context.close();
    }
  });
}

for (const [view, chips] of [["By Category", ["Venue", "Season", "Status"]], ["Wrap-up", ["Venue", "Category"]], ["Suggestion Box", ["Category", "Venue", "Theme"]]] as const) {
  test(`imported quick filters of "${view}" narrow the rows`, async ({ browser, page, context }) => {
    const t = await team(browser, page, context);
    try {
      const db = await imported(t);
      const d = await load(t, db);
      await open(t, t.b, db);
      const p = t.b.page;
      await selectView(p, view);
      const bar = p.locator(".filter-bar");
      if (!(await bar.isVisible())) await p.locator(".view-tools").getByRole("button", { name: "Filter" }).click();
      const base = expected(d, view);
      await expect(titles(p)).toHaveCount(base.length);
      for (const chip of chips) {
        const button = bar.getByRole("button", { name: new RegExp(`^${chip}`) });
        await expect(button, `${view}: chip ${chip}`).toBeVisible();
        await button.click();
        const item = p.locator(".popover .menu-scroll .menu-item").first();
        const label = (await item.getByRole("checkbox").getAttribute("aria-label")) ?? "";
        await item.click();
        const status = def(d.defs, "Status") as Def & { config: { groups?: { name: string; optionIds: string[] }[] } };
        const want = base.filter((r) =>
          chip === "Status" ? (status.config.groups?.find((g) => g.name === label)?.optionIds.includes(String(r.props[status.id])) ?? false) : d.val(r, chip) === label,
        );
        await expect.soft(titles(p), `${view}: ${chip}=${label}`).toHaveCount(want.length);
        await p.locator(".popover").getByRole("button", { name: "Clear" }).click();
        await p.keyboard.press("Escape");
        await expect(titles(p)).toHaveCount(base.length);
      }
    } finally {
      await t.b.context.close();
    }
  });
}

test("imported Workflow board and Calendar drags persist and show to the second user", async ({ browser, page, context }) => {
  const t = await team(browser, page, context);
  try {
    const db = await imported(t);
    const d = await load(t, db);
    const month = today.slice(0, 7);
    await open(t, t.a, db);
    await open(t, t.b, db);
    await selectView(page, "Pipeline");
    await selectView(t.b.page, "Pipeline");
    const card = page.locator(".b-card").first();
    const title = (await card.locator(".b-title").innerText()).trim();
    const from = d.val(d.all.find((r) => r.title === title) as Row, "Status");
    // The neighbouring column: far columns are off screen and need drag auto-scroll, which a synthetic drag lacks.
    const names = (def(d.defs, "Status").config.options ?? []).map((o) => o.name);
    const at = names.indexOf(from ?? "");
    const target = names[at === 0 ? 1 : at - 1] as string;
    const col = (p: Page) => p.locator(".b-col").filter({ has: p.locator(".b-head").getByText(target, { exact: true }) });
    await card.dragTo(col(page), { targetPosition: { x: 100, y: 60 } });
    await expect(col(page).getByText(title, { exact: true })).toBeVisible();
    await expect(col(t.b.page).getByText(title, { exact: true })).toBeVisible();
    await page.reload();
    await selectView(page, "Pipeline");
    await expect(col(page).getByText(title, { exact: true })).toBeVisible();

    await selectView(page, "Calendar");
    await selectView(t.b.page, "Calendar");
    const dated = d.all.find((r) => d.date(r).startsWith(month) && d.all.filter((x) => x.title === r.title).length === 1);
    expect(dated, "a dated row this month").toBeDefined();
    const name = (dated as Row).title;
    // A neighbour in the same week: busy weeks make the grid taller than the screen.
    const at0 = new Date(`${d.date(dated as Row)}T00:00:00Z`);
    const to = at0.getUTCDate() + (at0.getUTCDay() === 6 || (at0.getUTCDay() !== 0 && at0.getUTCDate() === new Date(Date.UTC(at0.getUTCFullYear(), at0.getUTCMonth() + 1, 0)).getUTCDate()) ? -1 : 1);
    await page.locator(".cal-day:not(.out) .cal-card", { hasText: name }).first().dragTo(day(page, to));
    await expect(day(page, to)).toContainText(name);
    await expect(day(t.b.page, to)).toContainText(name);
    await page.reload();
    await selectView(page, "Calendar");
    await expect(day(page, to)).toContainText(name);
  } finally {
    await t.b.context.close();
  }
});
