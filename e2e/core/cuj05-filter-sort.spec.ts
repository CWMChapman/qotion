// CUJ 5: filter and sort by every property type through the toolbar and header menu.
// e2e/cuj/51-db-filters covers the number input behaviour and filter focus; this covers each type's result set.
import { type Browser, type BrowserContext, type Page, expect, test } from "@playwright/test";
import { type Db, header, makeDb, option, pick, rows, saved, statusConfig, title, titles } from "./cuj05-helpers.ts";

test.use({ viewport: { width: 1600, height: 900 }, actionTimeout: 20_000, timezoneId: "America/Los_Angeles" });
test.describe.configure({ timeout: 150_000 });

const alpha = option("Alpha");
const beta = option("Beta", "green");
const todo = option("Todo", "gray");
const doing = option("Doing");
const done = option("Done", "green");

/** Rows r1 (low values), r2 (high values), r3 (everything empty). */
async function seeded(browser: Browser, context: BrowserContext, page: Page): Promise<Db> {
  const db = await makeDb(browser, context);
  const text = await db.add("Text", "text");
  const num = await db.add("Num", "number", { format: "number" });
  const sel = await db.add("Sel", "select", { options: [alpha, beta] });
  const stat = await db.add("Stat", "status", statusConfig([todo, doing, done], [todo, doing, done]));
  const date = await db.add("Due", "date");
  const url = await db.add("Link", "url");
  const check = await db.add("Check", "checkbox");
  await db.add("Calc", "formula", { formulaVersion: 1, expression: `prop("${num}") * 2` });
  const name = db.ids["Name"] ?? "";
  await db.row({ [name]: title("r2"), [text]: title("zebra"), [num]: 20, [sel]: beta.id, [stat]: done.id, [date]: { start: "2026-05-02" }, [url]: "https://z.example", [check]: true });
  await db.row({ [name]: title("r1"), [text]: title("apple"), [num]: 3, [sel]: alpha.id, [stat]: todo.id, [date]: { start: "2026-01-02" }, [url]: "https://a.example", [check]: false });
  await db.row({ [name]: title("r3") });
  await page.goto(db.url);
  await expect(rows(page)).toHaveCount(3, { timeout: 30_000 });
  return db;
}

/** Opens "Filter by…" (a searchable list, or a plain list in older builds). */
async function openFilterList(page: Page): Promise<void> {
  await page.locator(".view-tools").getByRole("button", { name: "Filter" }).click();
  const list = page.locator(".popover").getByText("Filter by…").or(page.getByRole("textbox", { name: "Filter by…" }));
  await expect(page.locator(".filter-bar")).toBeVisible();
  if (!(await list.first().isVisible())) await page.locator(".filter-bar").getByRole("button", { name: "Filter", exact: true }).click();
  await expect(page.locator(".popover").getByRole("menuitem").first()).toBeVisible();
}

async function addFilter(page: Page, property: string): Promise<void> {
  await openFilterList(page);
  await page.locator(".popover").getByRole("menuitem", { name: property, exact: true }).click();
  await expect(page.locator(".rule-edit")).toHaveCount(1);
}

const names = async (page: Page) => (await titles(page)).sort();

const FILTERS: Array<{ property: string; apply: (page: Page) => Promise<void>; expected: string[] }> = [
  { property: "Name", apply: async (p) => p.getByRole("textbox", { name: "Value" }).fill("r1"), expected: ["r1"] },
  { property: "Text", apply: async (p) => { await pick(p, "Condition", "contains"); await p.getByRole("textbox", { name: "Value" }).fill("zeb"); }, expected: ["r2"] },
  { property: "Num", apply: async (p) => { await pick(p, "Condition", ">"); await p.locator(".rule-edit input").fill("5"); }, expected: ["r2"] },
  { property: "Sel", apply: async (p) => pick(p, "Option", "Alpha"), expected: ["r1"] },
  { property: "Stat", apply: async (p) => pick(p, "Option", "Done"), expected: ["r2"] },
  { property: "Due", apply: async (p) => pick(p, "Condition", "is empty"), expected: ["r3"] },
  { property: "Link", apply: async (p) => { await pick(p, "Condition", "contains"); await p.getByRole("textbox", { name: "Value" }).fill("a.exa"); }, expected: ["r1"] },
  { property: "Check", apply: async () => {}, expected: ["r2"] },
];

for (const f of FILTERS) {
  test(`CUJ-05.4 filter by ${f.property} narrows rows and persists for both members`, async ({ browser, page, context }) => {
    const db = await seeded(browser, context, page);
    await addFilter(page, f.property);
    const stored = saved(page, "PUT", /\/views\//);
    // Checkbox starts as "is checked": nothing more to pick.
    await f.apply(page);
    await stored;
    await expect.poll(() => names(page), { timeout: 20_000 }).toEqual(f.expected);
    await page.reload();
    await expect.poll(() => names(page), { timeout: 30_000 }).toEqual(f.expected);
    const other = await db.second();
    await expect.poll(() => names(other), { timeout: 30_000 }).toEqual(f.expected);
  });
}

test("CUJ-05.4 a formula property can be filtered by", async ({ browser, page, context }) => {
  await seeded(browser, context, page);
  await addFilter(page, "Calc");
  await pick(page, "Condition", ">");
  const stored = saved(page, "PUT", /\/views\//);
  await page.locator(".rule-edit input").fill("10");
  await stored;
  await expect.poll(() => names(page), { timeout: 20_000 }).toEqual(["r2"]);
  await page.reload();
  await expect.poll(() => names(page), { timeout: 30_000 }).toEqual(["r2"]);
});

// Empty values sink to the bottom in both directions (packages/core sort.ts); false sorts before true.
const SORTS: Array<[string, string[]]> = [
  ["Name", ["r1", "r2", "r3"]],
  ["Text", ["r1", "r2", "r3"]],
  ["Num", ["r1", "r2", "r3"]],
  ["Sel", ["r1", "r2", "r3"]],
  ["Stat", ["r1", "r2", "r3"]],
  ["Due", ["r1", "r2", "r3"]],
  ["Link", ["r1", "r2", "r3"]],
  // r3 has no Num: the formula reads it as 0 and shows "0", which is a value, not an empty one.
  ["Calc", ["r3", "r1", "r2"]],
];

test("CUJ-05.5 sort ascending and descending by each type from the header menu", async ({ browser, page, context }) => {
  await seeded(browser, context, page);
  for (const [property, ascending] of SORTS) {
    for (const direction of ["ascending", "descending"] as const) {
      await header(page, property).click();
      await page.getByRole("menuitem", { name: `Sort ${direction}` }).click();
      const expected = direction === "ascending" ? ascending : property === "Name" ? ["r3", "r2", "r1"] : ["r2", "r1", "r3"];
      await expect.soft.poll(() => titles(page), { message: `${property} ${direction}`, timeout: 15_000 }).toEqual(expected);
    }
  }
  await header(page, "Check").click();
  const stored = saved(page, "PUT", /\/views\//);
  await page.getByRole("menuitem", { name: "Sort descending" }).click();
  await stored;
  await expect.poll(() => titles(page)).toEqual(["r2", "r1", "r3"]);
  // Let any queued view writes land before reloading.
  await page.waitForTimeout(2_000);
  await page.reload();
  await expect.poll(() => titles(page), { timeout: 30_000 }).toEqual(["r2", "r1", "r3"]);
});
