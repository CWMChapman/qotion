// CUJ 5: rename, change type, delete, undo, and select/status option management.
// e2e/cuj/56 covers option add/drag-reorder/recolour-in-select; e2e/cuj/29 covers header rename and delete confirm.
import { type Page, expect, test } from "@playwright/test";
import {
  addOption, cell, deleteOption, editProperty, header, makeDb, moveOptionUp, option, optionNames, optionRow, optionRows, pick,
  recolorOption, renameOption, rowProp, rows, saved, statusConfig, title,
} from "./cuj05-helpers.ts";

test.use({ viewport: { width: 1600, height: 900 }, actionTimeout: 20_000, timezoneId: "America/Los_Angeles" });
test.describe.configure({ timeout: 150_000 });

const alpha = option("Alpha");
const beta = option("Beta", "green");
const todo = option("Todo", "gray");
const doing = option("Doing");
const done = option("Done", "green");

test("CUJ-05.6 renaming each type keeps values, reaches the second member, and formulas keep working", async ({ browser, page, context }) => {
  const db = await makeDb(browser, context);
  const num = await db.add("number", "number", { format: "number" });
  const props: Record<string, unknown> = {
    [db.ids["Name"] ?? ""]: title("r1"),
    [await db.add("text", "text")]: title("words"),
    [num]: 4,
    [await db.add("select", "select", { options: [alpha] })]: alpha.id,
    [await db.add("status", "status", statusConfig([todo, doing, done], [todo, doing, done]))]: done.id,
    [await db.add("date", "date")]: { start: "2026-03-05" },
    [await db.add("url", "url")]: "https://a.example",
    [await db.add("checkbox", "checkbox")]: true,
  };
  await db.add("formula", "formula", { formulaVersion: 1, expression: `prop("${num}") * 2` });
  await db.row(props);
  await page.goto(db.url);
  await expect(rows(page)).toHaveCount(1, { timeout: 30_000 });
  const other = await db.second();
  await expect(rows(other)).toHaveCount(1, { timeout: 30_000 });
  const all = ["Name", "number", "text", "select", "status", "date", "url", "checkbox", "formula"];
  for (const name of all) {
    await header(page, name).click();
    await page.getByRole("textbox", { name: "Rename property" }).fill(`${name} v2`);
    const stored = saved(page, "PUT", /\/properties\//);
    await page.keyboard.press("Enter");
    await stored;
  }
  await page.reload();
  await expect(page.locator(".t-head .t-hname")).toHaveText(all.map((n) => `${n} v2`), { timeout: 30_000 });
  await expect(other.locator(".t-head .t-hname")).toHaveText(all.map((n) => `${n} v2`), { timeout: 30_000 });
  for (const [column, text] of [["number v2", "4"], ["text v2", "words"], ["select v2", "Alpha"], ["status v2", "Done"], ["date v2", "March 5, 2026"], ["url v2", "a.example"], ["formula v2", "8"]] as const) {
    await expect(await cell(page, column)).toContainText(text);
  }
});

interface Change {
  from: string;
  config?: object;
  value: unknown;
  to: string;
  shows: string;
}

const CHANGES: Change[] = [
  { from: "text", value: title("42"), to: "Number", shows: "42" },
  { from: "number", config: { format: "number" }, value: 42, to: "Text", shows: "42" },
  { from: "text", value: title("Urgent"), to: "Select", shows: "Urgent" },
  { from: "text", value: title("Urgent"), to: "Status", shows: "Urgent" },
  { from: "select", config: { options: [alpha] }, value: alpha.id, to: "Text", shows: "Alpha" },
  { from: "select", config: { options: [alpha] }, value: alpha.id, to: "Status", shows: "Alpha" },
  { from: "status", config: statusConfig([todo, doing, done], [todo, doing, done]), value: done.id, to: "Select", shows: "Done" },
  { from: "date", value: { start: "2026-03-05" }, to: "Text", shows: "2026-03-05" },
  { from: "text", value: title("2026-03-05"), to: "Date", shows: "March 5, 2026" },
  { from: "url", value: "https://a.example", to: "Text", shows: "https://a.example" },
  { from: "text", value: title("https://a.example"), to: "URL", shows: "a.example" },
  { from: "checkbox", value: true, to: "Text", shows: "true" },
];

async function changeType(page: Page, to: string): Promise<void> {
  await editProperty(page, "Prop");
  await pick(page, "Property type", to);
  const stored = saved(page, "PUT", /\/properties\//);
  await page.getByRole("button", { name: "Change type" }).click();
  await stored;
  await page.keyboard.press("Escape");
}

for (const c of CHANGES) {
  test(`CUJ-05.7 change type ${c.from} -> ${c.to} keeps the value`, async ({ browser, page, context }) => {
    const db = await makeDb(browser, context);
    const id = await db.add("Prop", c.from, c.config);
    await db.row({ [id]: c.value });
    await page.goto(db.url);
    await expect(rows(page)).toHaveCount(1, { timeout: 30_000 });
    await changeType(page, c.to);
    // The open page shows the converted value (and any options the server added) without a reload.
    await expect(await cell(page, "Prop")).toContainText(c.shows, { timeout: 20_000 });
    await page.reload();
    await expect(await cell(page, "Prop")).toContainText(c.shows, { timeout: 20_000 });
  });
}

test("CUJ-05.7 text -> Checkbox ticks a 'Yes' value; formula and back is allowed", async ({ browser, page, context }) => {
  const db = await makeDb(browser, context);
  const id = await db.add("Prop", "text");
  await db.row({ [id]: title("Yes") });
  await page.goto(db.url);
  await expect(rows(page)).toHaveCount(1, { timeout: 30_000 });
  await changeType(page, "Checkbox");
  await page.reload();
  await expect((await cell(page, "Prop")).getByRole("checkbox")).toBeChecked({ timeout: 30_000 });
  // The server allows one type conversion per 5 seconds.
  await page.waitForTimeout(5_500);
  await changeType(page, "Formula");
  await page.reload();
  await expect(header(page, "Prop")).toBeVisible({ timeout: 30_000 });
});

test("CUJ-05.8 delete each type removes the column and row-page value for both members", async ({ browser, page, context }) => {
  const db = await makeDb(browser, context);
  const types: Array<[string, object?]> = [["text"], ["number", { format: "number" }], ["select", { options: [alpha] }], ["status", statusConfig([todo, doing, done], [todo, doing, done])], ["date"], ["url"], ["checkbox"], ["formula", { formulaVersion: 1, expression: "1+1" }]];
  for (const [type, config] of types) await db.add(type, type, config);
  const rowId = await db.row({ [db.ids["Name"] ?? ""]: title("r1") });
  await page.goto(db.url);
  await expect(rows(page)).toHaveCount(1, { timeout: 30_000 });
  const other = await db.second();
  await expect(rows(other)).toHaveCount(1, { timeout: 30_000 });
  for (const [type] of types) {
    await header(page, type).click();
    await page.getByRole("menuitem", { name: "Delete property" }).click();
    const gone = saved(page, "DELETE", /\/properties\//);
    await page.getByRole("dialog", { name: "Delete property?" }).getByRole("button", { name: "Delete" }).click();
    await gone;
    await expect(header(page, type)).toHaveCount(0);
  }
  await expect(other.locator(".t-head .t-hname")).toHaveText(["Name"], { timeout: 30_000 });
  await page.goto(db.rowUrl(rowId));
  await expect(page.getByRole("button", { name: "+ Add a property" })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".row-prop")).toHaveCount(0);
});

test("CUJ-05.9 deleting a property can be undone, values included", async ({ browser, page, context }) => {
  const db = await makeDb(browser, context);
  const id = await db.add("Prop", "text");
  await db.row({ [id]: title("keep me") });
  await page.goto(db.url);
  await expect(rows(page)).toHaveCount(1, { timeout: 30_000 });
  await header(page, "Prop").click();
  await page.getByRole("menuitem", { name: "Delete property" }).click();
  const gone = saved(page, "DELETE", /\/properties\//);
  await page.getByRole("dialog", { name: "Delete property?" }).getByRole("button", { name: "Delete" }).click();
  await gone;
  const undo = page.getByRole("button", { name: "Undo" });
  if (await undo.isVisible()) await undo.click();
  else await page.keyboard.press("ControlOrMeta+z");
  await expect(header(page, "Prop")).toBeVisible({ timeout: 10_000 });
  await expect(await cell(page, "Prop")).toContainText("keep me");
});

test("CUJ-05.9 a cell edit and a cleared value can be undone with Cmd/Ctrl+Z", async ({ browser, page, context }) => {
  const db = await makeDb(browser, context);
  const id = await db.add("Prop", "text");
  await db.row({ [id]: title("before") });
  await page.goto(db.url);
  await expect(rows(page)).toHaveCount(1, { timeout: 30_000 });
  await (await cell(page, "Prop")).locator(".editable").click();
  await page.locator(".text-editor textarea").fill("after");
  const stored = saved(page, "PATCH", /\/rows\//);
  await page.keyboard.press("Enter");
  await stored;
  await page.keyboard.press("ControlOrMeta+z");
  await expect(await cell(page, "Prop")).toContainText("before", { timeout: 10_000 });
});

test("CUJ-05.10 select options: rename, recolour, reorder by keyboard, delete", async ({ browser, page, context }) => {
  const db = await makeDb(browser, context);
  const sel = await db.add("Sel", "select", { options: [alpha, beta, option("Gamma", "red")] });
  const rowId = await db.row({ [sel]: alpha.id });
  await page.goto(db.url);
  await expect(rows(page)).toHaveCount(1, { timeout: 30_000 });
  const other = await db.second();
  await expect(await cell(other, "Sel")).toContainText("Alpha", { timeout: 30_000 });

  const names = () => optionNames(page);
  const put = () => saved(page, "PUT", /\/properties\//);
  await editProperty(page, "Sel");
  await expect.poll(names).toEqual(["Alpha", "Beta", "Gamma"]);
  let stored = put();
  await renameOption(page, "Alpha", "Delta");
  await stored;
  await expect.poll(names).toEqual(["Delta", "Beta", "Gamma"]);
  await expect(await cell(page, "Sel")).toContainText("Delta");
  if (!(await optionRows(page).first().isVisible())) await editProperty(page, "Sel");
  stored = put();
  await recolorOption(page, "Delta", "Red");
  await stored;
  await expect((await cell(page, "Sel")).locator(".pill")).toHaveClass(/pill--red/);
  if (!(await optionRows(page).first().isVisible())) await editProperty(page, "Sel");
  stored = put();
  await moveOptionUp(page, "Beta");
  await stored;
  await expect.poll(names).toEqual(["Beta", "Delta", "Gamma"]);
  stored = put();
  await deleteOption(page, "Delta");
  await stored;
  await expect.poll(names).toEqual(["Beta", "Gamma"]);
  await expect(await cell(page, "Sel")).toHaveText("");
  await expect(await cell(other, "Sel")).toHaveText("", { timeout: 30_000 });
  await page.goto(db.rowUrl(rowId));
  await expect(rowProp(page, "Sel").locator(".editable")).toHaveText("Empty", { timeout: 30_000 });
});

test("CUJ-05.10 select options can be created by typing in the cell", async ({ browser, page, context }) => {
  const db = await makeDb(browser, context);
  await db.add("Sel", "select", { options: [alpha] });
  await db.row({});
  await page.goto(db.url);
  await expect(rows(page)).toHaveCount(1, { timeout: 30_000 });
  await (await cell(page, "Sel")).locator(".editable").click();
  await page.locator(".option-menu input").fill("Gamma");
  await page.keyboard.press("Enter");
  await expect(await cell(page, "Sel")).toContainText("Gamma", { timeout: 10_000 });
});

test("CUJ-05.10 status options: add, rename, recolour, move group, delete", async ({ browser, page, context }) => {
  const db = await makeDb(browser, context);
  const stat = await db.add("Stat", "status", statusConfig([todo, doing, done], [todo, doing, done]));
  await db.row({ [stat]: doing.id });
  await page.goto(db.url);
  await expect(rows(page)).toHaveCount(1, { timeout: 30_000 });
  const put = () => saved(page, "PUT", /\/properties\//);
  const reopen = async () => {
    await page.reload();
    await editProperty(page, "Stat");
  };
  await editProperty(page, "Stat");
  let stored = put();
  await addOption(page, "Review");
  await stored;
  await reopen();
  await expect.poll(() => optionNames(page)).toContain("Review");
  stored = put();
  await renameOption(page, "Doing", "Working");
  await stored;
  await expect(await cell(page, "Stat")).toContainText("Working");
  await reopen();
  stored = put();
  await recolorOption(page, "Working", "Pink");
  await stored;
  await reopen();
  await expect((await cell(page, "Stat")).locator(".pill")).toHaveClass(/pill--pink/);
  // Move to another status group (submenu item, or a per-row select).
  const row = await optionRow(page, "Working");
  stored = put();
  const select = row.getByRole("combobox", { name: /group/i });
  if (await select.count()) await select.selectOption({ label: "Complete" });
  else {
    await row.getByRole("button", { name: "Option actions" }).click({ timeout: 5_000 });
    await page.locator(".option-submenu").getByRole("menuitem", { name: "Complete" }).click();
  }
  await stored;
  await reopen();
  stored = put();
  await deleteOption(page, "Working");
  await stored;
  await expect.poll(() => optionNames(page)).not.toContain("Working");
  await expect(await cell(page, "Stat")).toHaveText("");
});
