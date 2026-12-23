// CUJ 5: Created time, Last edited time, Created by and Last edited by: added from the UI, read-only everywhere,
// sorted, filtered, converted to and from a date, shown in lists, and live for a second member.
import { type Browser, type BrowserContext, type Page, expect, test } from "@playwright/test";
import { addView } from "./cuj04-helpers.ts";
import { type Db, cell, editProperty, header, makeDb, option, pick, rowProp, rows, saved, sessionApi, title, titles } from "./cuj05-helpers.ts";

test.use({ viewport: { width: 1600, height: 900 }, actionTimeout: 20_000, timezoneId: "America/Los_Angeles" });
test.describe.configure({ timeout: 180_000 });

const TYPES = ["Created time", "Last edited time", "Created by", "Last edited by"] as const;
const OWNER = "Props Owner";
const MEMBER = "Props Member";
/** The full date and time, e.g. "December 10, 2026 8:56 AM". */
const STAMP = /^[A-Z][a-z]+ \d{1,2}, \d{4} \d{1,2}:\d{2} [AP]M$/;
const shows = (type: string): RegExp => (type.endsWith("time") ? STAMP : new RegExp(`${OWNER}$`));

/** Alpha and Bravo are made by the owner, then Charlie by the second member. */
async function seeded(browser: Browser, context: BrowserContext, page: Page) {
  const db = await makeDb(browser, context);
  const name = db.ids["Name"] ?? "";
  const alpha = await db.row({ [name]: title("Alpha") });
  await db.row({ [name]: title("Bravo") });
  await page.goto(db.url);
  const other = await db.second();
  const member = await sessionApi(other, db);
  await expect(rows(other)).toHaveCount(2, { timeout: 30_000 });
  await member.post(`${member.collectionUrl}/rows`, { props: { [name]: title("Charlie") } });
  await expect(rows(page)).toHaveCount(3, { timeout: 30_000 });
  await expect(rows(other)).toHaveCount(3, { timeout: 30_000 });
  return { db, other, alpha };
}

async function addFromUi(page: Page, type: string): Promise<void> {
  await page.getByRole("button", { name: "+ Property" }).click();
  const viewSaved = saved(page, "PUT", /\/views\//);
  await page.locator(".prop-editor__type-menu").getByRole("button", { name: type, exact: true }).click();
  await viewSaved;
  await expect(header(page, type)).toBeVisible();
}

/** Adds the four by API, as columns of the table. */
async function addAll(db: Db, page: Page): Promise<void> {
  for (const type of TYPES) await db.add(type, type.toLowerCase().replaceAll(" ", "_"));
  await page.reload();
  await expect(header(page, "Last edited by")).toBeVisible({ timeout: 30_000 });
}

const editors = (page: Page) => page.locator(".popover, .text-editor, .option-menu, .date-picker");

test("CUJ-05.7 each created/edited type is added from + and is filled and read-only in table, row page, board and list", async ({ browser, page, context }) => {
  const { db, alpha } = await seeded(browser, context, page);
  const stage = await db.add("Stage", "select", { options: [option("Open")] });
  for (const type of TYPES) {
    await addFromUi(page, type);
    for (const index of [0, 1]) await expect(await cell(page, type, index)).toHaveText(shows(type));
    const value = (await cell(page, type)).locator(".editable");
    await expect(value).toHaveAttribute("title", "Set automatically");
    await expect(value).toHaveClass(/readonly/);
    await value.click();
    await expect(editors(page)).toHaveCount(0);
  }
  await expect(await cell(page, "Created by", 2)).toHaveText(new RegExp(`${MEMBER}$`));

  const api = await sessionApi(page, db);
  const ids = await api.propertyIds();
  const columns = [db.ids["Name"] ?? "", ...TYPES.map((t) => ids[t] ?? ""), stage];

  await page.goto(db.rowUrl(alpha));
  for (const type of TYPES) {
    const value = rowProp(page, type).locator(".editable");
    await expect(value).toHaveText(shows(type), { timeout: 30_000 });
    await expect(value).toHaveAttribute("title", "Set automatically");
    await value.click();
    await expect(editors(page)).toHaveCount(0);
  }

  await page.goto(db.url);
  await addView(page, "Board");
  await api.show("board", columns);
  await page.reload();
  await page.getByRole("tab", { name: "Board" }).click();
  const card = page.locator(".b-card").filter({ hasText: "Alpha" });
  await expect(card.locator(".b-created_time")).toHaveText(/\d{4}/, { timeout: 30_000 });
  await expect(card.locator(".b-last_edited_time")).toHaveText(/\d{4}/);
  await expect(card.locator(".b-created_by .person-chip__name")).toHaveText(OWNER);
  await expect(card.locator(".b-last_edited_by .person-chip__name")).toHaveText(OWNER);
  await expect(card.locator(".b-created_by .editable")).toHaveAttribute("title", "Set automatically");
  await card.locator(".b-created_time .editable").click();
  await expect(page.locator(".date-picker, .text-editor")).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(alpha)); // The click went through to the card, which opens the row.

  await page.goto(db.url);
  await addView(page, "List");
  await api.show("list", columns);
  await page.reload();
  await page.getByRole("tab", { name: "List" }).click();
  const line = page.locator(".list-row").filter({ hasText: "Alpha" });
  await expect(line.locator(".list-value.type-created_time")).toHaveText(STAMP, { timeout: 30_000 });
  await expect(line.locator(".list-value.type-last_edited_time")).toHaveText(STAMP);
  await expect(line.locator(".list-value.type-created_by .person-chip__name")).toHaveText(OWNER);
  await expect(line.locator(".list-value.type-last_edited_by .person-chip__name")).toHaveText(OWNER);
  // Right-aligned: the values sit after the title and end at the row's right edge.
  const [rowBox, nameBox, valuesBox] = await Promise.all([line.boundingBox(), line.locator(".list-name").boundingBox(), line.locator(".list-values").boundingBox()]);
  if (rowBox === null || nameBox === null || valuesBox === null) throw new Error("list row not laid out");
  expect(valuesBox.x).toBeGreaterThan(nameBox.x + nameBox.width);
  expect(rowBox.x + rowBox.width - (valuesBox.x + valuesBox.width)).toBeLessThan(24);
  await line.locator(".list-value.type-created_time").click();
  await expect(page.locator(".date-picker, .text-editor")).toHaveCount(0);
});

test("CUJ-05.8 created/edited properties sort ascending and descending", async ({ browser, page, context }) => {
  const { db } = await seeded(browser, context, page);
  await db.add("Note", "text");
  await addAll(db, page);
  // Bravo becomes the most recently edited row.
  const stored = saved(page, "PATCH", /\/rows\//);
  await (await cell(page, "Note", 1)).locator(".editable").click();
  await page.locator(".text-editor textarea").fill("touched");
  await page.keyboard.press("Enter");
  await stored;

  const SORTS: Array<[string, string[], string[]]> = [
    ["Created time", ["Alpha", "Bravo", "Charlie"], ["Charlie", "Bravo", "Alpha"]],
    ["Last edited time", ["Alpha", "Charlie", "Bravo"], ["Bravo", "Charlie", "Alpha"]],
    // By display name; equal names keep the manual order.
    ["Created by", ["Charlie", "Alpha", "Bravo"], ["Alpha", "Bravo", "Charlie"]],
    ["Last edited by", ["Charlie", "Alpha", "Bravo"], ["Alpha", "Bravo", "Charlie"]],
  ];
  for (const [property, ascending, descending] of SORTS) {
    for (const [direction, expected] of [["ascending", ascending], ["descending", descending]] as const) {
      await header(page, property).click();
      await page.getByRole("menuitem", { name: `Sort ${direction}` }).click();
      await expect.poll(() => titles(page), { message: `${property} ${direction}`, timeout: 15_000 }).toEqual(expected);
    }
  }
});

test("CUJ-05.9 filter by Created time and Created by", async ({ browser, page, context }) => {
  const { db } = await seeded(browser, context, page);
  await addAll(db, page);
  const names = async () => (await titles(page)).sort();
  const all = ["Alpha", "Bravo", "Charlie"];

  await page.locator(".view-tools").getByRole("button", { name: "Filter" }).click();
  await page.locator(".popover").getByRole("menuitem", { name: "Created time", exact: true }).click();
  await expect(page.locator(".rule-edit")).toHaveCount(1);
  await pick(page, "Condition", "is within");
  await pick(page, "Relative range", "Past week");
  await expect.poll(names).toEqual(all);
  await pick(page, "Condition", "is before");
  await pick(page, "Relative day", "Today");
  await expect.poll(names).toEqual([]);
  await pick(page, "Relative day", "Tomorrow");
  await expect.poll(names).toEqual(all);

  await pick(page, "Property", "Created by");
  await pick(page, "Condition", "is");
  await pick(page, "Person", "Me");
  await expect.poll(names).toEqual(["Alpha", "Bravo"]);
  await pick(page, "Condition", "is not");
  await expect.poll(names).toEqual(["Charlie"]);
  const stored = saved(page, "PUT", /\/views\//);
  await pick(page, "Person", MEMBER);
  await stored;
  await expect.poll(names).toEqual(["Alpha", "Bravo"]);
  await page.reload();
  await expect.poll(names, { timeout: 30_000 }).toEqual(["Alpha", "Bravo"]);
});

test("CUJ-05.10 Date converts to Created time after a confirm, and back to an empty Date", async ({ browser, page, context }) => {
  const db = await makeDb(browser, context);
  const name = db.ids["Name"] ?? "";
  const when = await db.add("When", "date");
  await db.row({ [name]: title("Alpha"), [when]: { start: "2020-03-04" } });
  await db.row({ [name]: title("Bravo") });
  await page.goto(db.url);
  await expect(await cell(page, "When")).toHaveText(/2020/, { timeout: 30_000 });

  await editProperty(page, "When");
  await pick(page, "Property type", "Created time");
  const confirm = page.locator(".prop-editor__confirm");
  await expect(confirm).toContainText("Values in 1 row will be replaced by the created time.");
  await confirm.getByRole("button", { name: "Change type" }).click();
  await page.keyboard.press("Escape");
  for (const index of [0, 1]) await expect(await cell(page, "When", index)).toHaveText(STAMP);

  // The server throttles type conversions per database, so ask again until it takes this one.
  await expect(async () => {
    await page.keyboard.press("Escape"); // Closes the editor a refused attempt left open.
    await editProperty(page, "When");
    const answered = page.waitForResponse((r) => r.request().method() === "PUT" && /\/properties\//.test(r.url()), { timeout: 5_000 });
    await pick(page, "Property type", "Date");
    await expect(confirm).toHaveCount(0);
    expect((await answered).status()).toBe(200);
  }).toPass({ timeout: 15_000 });
  await page.keyboard.press("Escape");
  for (const index of [0, 1]) await expect(await cell(page, "When", index)).toHaveText("");
  await page.reload();
  await expect(rows(page)).toHaveCount(2, { timeout: 30_000 });
  for (const index of [0, 1]) await expect(await cell(page, "When", index)).toHaveText("");
});

test("CUJ-05.11 Last edited changes live after a property edit, and after reload after a body edit", async ({ browser, page, context }) => {
  const { db, other, alpha } = await seeded(browser, context, page);
  await db.add("Note", "text");
  await addAll(db, page);
  await header(page, "Last edited time").click();
  await page.getByRole("menuitem", { name: "Sort ascending" }).click();
  await expect.poll(() => titles(page)).toEqual(["Alpha", "Bravo", "Charlie"]);
  await expect(await cell(page, "Last edited by")).toHaveText(new RegExp(`${OWNER}$`));
  const alphaIndex = async (on: Page) => (await titles(on)).indexOf("Alpha");

  // The member edits Alpha: without reloading, the owner sees it move to the end with the member as its last editor.
  await expect(header(other, "Note")).toBeVisible({ timeout: 30_000 });
  await (await cell(other, "Note", await alphaIndex(other))).locator(".editable").click();
  await other.locator(".text-editor textarea").fill("fresh");
  await other.keyboard.press("Enter");
  await expect.poll(() => titles(page), { timeout: 30_000 }).toEqual(["Bravo", "Charlie", "Alpha"]);
  await expect(await cell(page, "Last edited by", await alphaIndex(page))).toHaveText(new RegExp(`${MEMBER}$`));

  // The owner writes in Alpha's body: they become its last editor, which the member sees on reload.
  await page.goto(db.rowUrl(alpha));
  const body = page.locator(".bn-editor");
  await body.click();
  await page.keyboard.type("written by the owner");
  await expect(body).toContainText("written by the owner");
  await expect(async () => {
    await other.reload();
    await expect(rows(other)).toHaveCount(3);
    await expect(await cell(other, "Last edited by", await alphaIndex(other))).toHaveText(new RegExp(`${OWNER}$`), { timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  await expect(await cell(other, "Created by", await alphaIndex(other))).toHaveText(new RegExp(`${OWNER}$`));
});
