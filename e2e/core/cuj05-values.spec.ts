// CUJ 5: each property type that exists is created, edited inline and on the row page, cleared, and seen by a second member.
// Already covered elsewhere (not repeated): e2e/cuj/50-db-values (date/url parsing, formula column), 56 (option add/drag/recolour), 29 (duplicate, reorder, hide).
import { type Locator, type Page, expect, test } from "@playwright/test";
import { cell, editProperty, makeDb, option, pick, rowProp, rows, saved, statusConfig, title } from "./cuj05-helpers.ts";

test.use({ viewport: { width: 1600, height: 900 }, actionTimeout: 20_000, timezoneId: "America/Los_Angeles" });
test.describe.configure({ timeout: 150_000 });

test("CUJ-05.1 every type can be added from the UI and reaches a second member live", async ({ browser, page, context }) => {
  const db = await makeDb(browser, context);
  await page.goto(db.url);
  const other = await db.second();
  await expect(other.getByRole("tab", { name: "Table" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "+ Property" }).click();
  await expect(page.locator(".prop-editor__type-menu").getByRole("button")).toHaveText(
    ["Text", "Number", "Select", "Multi-select", "Status", "Date", "Person", "URL", "Email", "Phone", "Checkbox", "Files & media", "Formula", "Relation", "Rollup", "Created time", "Last edited time", "Created by", "Last edited by"],
  );
  await page.keyboard.press("Escape");
  for (const type of ["Text", "Number", "Select", "Status", "Date", "URL", "Checkbox", "Formula"]) {
    await page.getByRole("button", { name: "+ Property" }).click();
    await page.getByRole("textbox", { name: "New property name" }).fill(`P ${type}`);
    const viewSaved = saved(page, "PUT", /\/views\//);
    await page.locator(".prop-editor__type-menu").getByRole("button", { name: type, exact: true }).click();
    await viewSaved;
  }
  const all = ["Name", "P Text", "P Number", "P Select", "P Status", "P Date", "P URL", "P Checkbox", "P Formula"];
  await expect(page.locator(".t-head .t-hname")).toHaveText(all);
  await expect(other.locator(".t-head .t-hname")).toHaveText(all, { timeout: 30_000 });
  await page.reload();
  await expect(page.locator(".t-head .t-hname")).toHaveText(all);
});

interface Case {
  type: string;
  config?: object;
  /** Edit through the open cell or row-page value. */
  set: (page: Page, value: Locator, n: 1 | 2) => Promise<void>;
  shows: [string, string];
  /** Absent: the type cannot be emptied from the UI. */
  clear?: (page: Page, value: Locator) => Promise<void>;
}

const editText = (first: string, second: string) => async (page: Page, value: Locator, n: 1 | 2) => {
  await value.locator(".editable").click();
  await page.locator(".text-editor textarea").fill(n === 1 ? first : second);
  await page.keyboard.press("Enter");
};
const clearText = async (page: Page, value: Locator) => {
  await value.locator(".editable").click();
  await page.locator(".text-editor textarea").fill("");
  await page.keyboard.press("Enter");
};
const one = option("Alpha");
const two = option("Beta", "green");
const todo = option("Todo", "gray");
const doing = option("Doing");
const done = option("Done", "green");
const pickOption = (first: string, second: string) => async (page: Page, value: Locator, n: 1 | 2) => {
  await value.locator(".editable").click();
  await page.locator(".option-menu .menu-item").filter({ hasText: n === 1 ? first : second }).click();
};
const removePill = async (page: Page, value: Locator) => {
  await value.locator(".editable").click();
  await expect(page.locator(".option-menu")).toBeVisible();
  await page.locator(".option-menu .option-search").getByRole("button", { name: /^Remove / }).click({ timeout: 8_000 });
  await page.keyboard.press("Escape");
};
const typeDate = (first: string, second: string) => async (page: Page, value: Locator, n: 1 | 2) => {
  await value.locator(".editable").click();
  await page.getByPlaceholder("Type a date…").fill(n === 1 ? first : second);
  await page.keyboard.press("Enter");
};

const CASES: Case[] = [
  { type: "text", set: editText("first words", "second words"), shows: ["first words", "second words"], clear: clearText },
  { type: "number", config: { format: "number" }, set: editText("12", "-7.5"), shows: ["12", "-7.5"], clear: clearText },
  { type: "url", set: editText("example.com/a", "https://example.org/b"), shows: ["example.com/a", "example.org/b"], clear: clearText },
  { type: "select", config: { options: [one, two] }, set: pickOption("Alpha", "Beta"), shows: ["Alpha", "Beta"], clear: removePill },
  { type: "status", config: statusConfig([todo, doing, done], [todo, doing, done]), set: pickOption("Doing", "Done"), shows: ["Doing", "Done"] },
  {
    type: "date",
    set: typeDate("2026-03-05", "2026-04-06"),
    shows: ["March 5, 2026", "April 6, 2026"],
    clear: async (page, value) => {
      await value.locator(".editable").click();
      await page.locator(".date-picker").getByRole("button", { name: "Clear" }).click();
    },
  },
];

for (const c of CASES) {
  test(`CUJ-05.2 ${c.type}: edit in table, edit on row page, clear, second member sees it`, async ({ browser, page, context }) => {
    const db = await makeDb(browser, context);
    await db.add("Prop", c.type, c.config);
    const rowId = await db.row({ [db.ids["Name"] ?? ""]: title("Row one") });
    await page.goto(db.url);
    await expect(rows(page)).toHaveCount(1, { timeout: 30_000 });
    const other = await db.second();
    await expect(rows(other)).toHaveCount(1, { timeout: 30_000 });

    // Table edit: shown, live for the second member, kept after reload.
    let stored = saved(page, "PATCH", /\/rows\//);
    await c.set(page, await cell(page, "Prop"), 1);
    await stored;
    await expect(await cell(page, "Prop")).toContainText(c.shows[0]);
    await expect(await cell(other, "Prop")).toContainText(c.shows[0], { timeout: 30_000 });
    await page.reload();
    await expect(await cell(page, "Prop")).toContainText(c.shows[0], { timeout: 30_000 });

    // Row page edit.
    await page.goto(db.rowUrl(rowId));
    const value = rowProp(page, "Prop");
    await expect(value).toContainText(c.shows[0], { timeout: 30_000 });
    stored = saved(page, "PATCH", /\/rows\//);
    await c.set(page, value, 2);
    await stored;
    await expect(value).toContainText(c.shows[1]);
    await page.reload();
    await expect(value).toContainText(c.shows[1], { timeout: 30_000 });
    await expect(await cell(other, "Prop")).toContainText(c.shows[1], { timeout: 30_000 });

    if (c.clear === undefined) {
      // As Notion: the status picker shows the current value and offers no way to remove it.
      await value.locator(".editable").click();
      await expect(page.locator(".option-menu .option-search")).toContainText(c.shows[1]);
      await expect(page.locator(".option-menu .option-search").getByRole("button")).toHaveCount(0);
      return;
    }

    // Clear (from the row page), kept after reload and empty in the table.
    stored = saved(page, "PATCH", /\/rows\//);
    await c.clear(page, value);
    await stored;
    await page.reload();
    await expect(value.locator(".editable")).toHaveText("Empty", { timeout: 30_000 });
    await page.goto(db.url);
    await expect(await cell(page, "Prop")).toHaveText("", { timeout: 30_000 });
    await expect(await cell(other, "Prop")).toHaveText("", { timeout: 30_000 });
  });
}

test("CUJ-05.2 checkbox: toggle in table and on row page, untick to clear", async ({ browser, page, context }) => {
  const db = await makeDb(browser, context);
  await db.add("Prop", "checkbox");
  const rowId = await db.row({ [db.ids["Name"] ?? ""]: title("Row one") });
  await page.goto(db.url);
  await expect(rows(page)).toHaveCount(1, { timeout: 30_000 });
  const other = await db.second();
  await expect(rows(other)).toHaveCount(1, { timeout: 30_000 });
  let stored = saved(page, "PATCH", /\/rows\//);
  await (await cell(page, "Prop")).getByRole("checkbox").click();
  await stored;
  await expect((await cell(other, "Prop")).getByRole("checkbox")).toBeChecked({ timeout: 30_000 });
  await page.goto(db.rowUrl(rowId));
  const box = rowProp(page, "Prop").getByRole("checkbox");
  await expect(box).toBeChecked({ timeout: 30_000 });
  stored = saved(page, "PATCH", /\/rows\//);
  await box.click();
  await stored;
  await page.reload();
  await expect(box).not.toBeChecked({ timeout: 30_000 });
  await expect((await cell(other, "Prop")).getByRole("checkbox")).not.toBeChecked({ timeout: 30_000 });
});

test("CUJ-05.2 title: edit in table and on row page, clear to Untitled", async ({ browser, page, context }) => {
  const db = await makeDb(browser, context);
  const rowId = await db.row({ [db.ids["Name"] ?? ""]: title("Row one") });
  await page.goto(db.url);
  await expect(rows(page)).toHaveCount(1, { timeout: 30_000 });
  const other = await db.second();
  await expect(rows(other)).toHaveCount(1, { timeout: 30_000 });
  let stored = saved(page, "PATCH", /\/(rows|pages)\//);
  await editText("Renamed row", "")(page, await cell(page, "Name"), 1);
  await stored;
  await expect(await cell(other, "Name")).toContainText("Renamed row", { timeout: 30_000 });
  await page.goto(db.rowUrl(rowId));
  const name = page.getByLabel("Page title");
  await expect(name).toHaveText(/Renamed row/, { timeout: 30_000, useInnerText: true }).catch(async () => expect(name).toHaveValue("Renamed row"));
  stored = saved(page, "PATCH", /\/(rows|pages)\//);
  await name.fill("From row page");
  await stored;
  await expect(await cell(other, "Name")).toContainText("From row page", { timeout: 30_000 });
  await page.goto(db.url);
  stored = saved(page, "PATCH", /\/(rows|pages)\//);
  await clearText(page, await cell(page, "Name"));
  await stored;
  await page.reload();
  await expect(await cell(page, "Name")).toContainText("Untitled", { timeout: 30_000 });
});

test("CUJ-05.3 formula computes, follows its inputs, and is read-only in table and row page", async ({ browser, page, context }) => {
  const db = await makeDb(browser, context);
  const score = await db.add("Score", "number", { format: "number" });
  await db.add("Calc", "formula", { formulaVersion: 1, expression: `prop("${score}") * 2` });
  const rowId = await db.row({ [db.ids["Name"] ?? ""]: title("Row one"), [score]: 4 });
  await page.goto(db.url);
  await expect(await cell(page, "Calc")).toHaveText("8", { timeout: 30_000 });
  await (await cell(page, "Calc")).click();
  await expect(page.locator(".text-editor")).toHaveCount(0);
  await editText("5", "")(page, await cell(page, "Score"), 1);
  await expect(await cell(page, "Calc")).toHaveText("10");
  await page.goto(db.rowUrl(rowId));
  await expect(rowProp(page, "Calc")).toContainText("10", { timeout: 30_000 });
  await rowProp(page, "Calc").locator(".editable").click();
  await expect(page.locator(".text-editor")).toHaveCount(0);
});

test("CUJ-05.3 number formats apply from the property editor and persist", async ({ browser, page, context }) => {
  const db = await makeDb(browser, context);
  const score = await db.add("Score", "number", { format: "number" });
  await db.row({ [score]: 1234.5 });
  await page.goto(db.url);
  await expect(await cell(page, "Score")).toHaveText("1234.5", { timeout: 30_000 });
  for (const [label, shown] of [["Number with commas", "1,234.5"], ["Percent", /%$/], ["Number", "1234.5"]] as const) {
    await editProperty(page, "Score");
    const stored = saved(page, "PUT", /\/properties\//);
    await pick(page, "Number format", label);
    await stored;
    await page.reload();
    await expect(await cell(page, "Score")).toHaveText(shown, { timeout: 30_000 });
  }
});
