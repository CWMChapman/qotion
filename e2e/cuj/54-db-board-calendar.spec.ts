import { type BrowserContext, type Locator, type Page, expect, test } from "@playwright/test";
import { type SignedIn, signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

interface Property {
  def: { id: string; name: string; type: string; config: { options?: { id: string; name: string }[] } };
}

interface Db {
  user: SignedIn;
  id: string;
  titleId: string;
}

const MONTH = new Date().toISOString().slice(0, 7);
const day = (n: number): string => `${MONTH}-${String(n).padStart(2, "0")}`;

async function setup(page: Page, context: BrowserContext, email: string): Promise<Db> {
  const user = await signIn(context, { email: uniqueEmail(email), name: "Board Calendar Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.type("/database");
  const created = page.waitForResponse((r) => r.request().method() === "POST" && /\/collections$/.test(r.url()) && r.ok());
  await page.getByRole("option", { name: /Full-page database/i }).first().click();
  const bundle = (await (await created).json()) as { collection: { id: string }; properties: Property[] };
  await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();
  const title = bundle.properties.find((p) => p.def.type === "title");
  if (title === undefined) throw new Error("no title property");
  return { user, id: bundle.collection.id, titleId: title.def.id };
}

async function addProperty(page: Page, name: string, type: string): Promise<Property["def"]> {
  await page.getByRole("button", { name: "+ Property" }).click();
  await expect(page.getByRole("textbox", { name: "New property name" })).toBeFocused();
  await page.keyboard.type(name);
  const created = page.waitForResponse((r) => r.request().method() === "POST" && /\/properties$/.test(r.url()) && r.ok());
  const shown = page.waitForResponse((r) => r.request().method() === "PUT" && /\/views\//.test(r.url()) && r.ok());
  await page.locator(".prop-editor__type-menu").getByRole("button", { name: type, exact: true }).click();
  await shown;
  const body = (await (await created).json()) as { property: Property };
  await expect(page.locator(".t-head").getByText(name, { exact: true })).toBeVisible();
  return body.property.def;
}

async function addRow({ page, db }: { page: Page; db: Db }, title: string, props: Record<string, unknown>): Promise<void> {
  const res = await page.request.post(`/api/v1/workspaces/${db.user.workspaceId}/collections/${db.id}/rows`, {
    headers: {
      Origin: new URL(page.url()).origin,
      "X-TN-Account": String(db.user.accountIndex),
      "X-TN-User": db.user.userId,
    },
    data: { props: { [db.titleId]: [{ text: title }], ...props } },
  });
  expect(res.ok(), await res.text()).toBe(true);
}

async function addView(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: "Add view" }).click();
  await page.getByRole("menuitem", { name: label }).click();
  await expect(page.getByRole("tab", { name: label, selected: true })).toBeVisible();
}

async function deleteProperty(page: Page, name: string): Promise<void> {
  await page.getByRole("tab", { name: "Table" }).click();
  await page.locator(".t-hcell").filter({ hasText: new RegExp(`^${name}$`) }).click();
  await page.getByRole("menuitem", { name: "Delete property" }).click();
  await page.getByRole("dialog", { name: "Delete property?" }).getByRole("button", { name: "Delete" }).click();
  await expect(page.locator(".t-head").getByText(name, { exact: true })).toHaveCount(0);
}

async function closePeek(page: Page): Promise<void> {
  await page.locator(".peek").getByRole("button", { name: /close/i }).first().click();
  await expect(page.locator(".peek")).toHaveCount(0);
}

const cell = (page: Page, n: number): Locator => page.locator(".cal-day:not(.out)").nth(n - 1);

test.describe("CUJ-54 board and calendar", () => {
  test.use({ viewport: { width: 1300, height: 850 }, timezoneId: "UTC" });
  test.setTimeout(120_000);

  test("calendar: time kept on drag, keyboard open, undated drag, date property switch and deletion", async ({ page, context }) => {
    const db = await setup(page, context, "cuj54cal");
    const due = await addProperty(page, "Due", "Date");
    const other = await addProperty(page, "Other", "Date");
    await addRow({ page, db }, "Timed row with a title far too long to fit on one line of a card", {
      [due.id]: { start: `${day(10)}T18:00:00.000Z` },
      [other.id]: { start: day(20) },
    });
    await addRow({ page, db }, "Undated", {});
    await addView(page, "Calendar");

    const timed = page.locator(".cal-card", { hasText: "Timed row" });
    await expect(cell(page, 10).locator(".cal-card")).toContainText("6:00 PM");
    const title = timed.locator(".cal-card-title");
    const line = await title.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    // The card clamps a long title to two lines.
    expect(await title.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThanOrEqual(2 * (line ?? 0) + 2);

    await timed.dragTo(cell(page, 12));
    await expect(cell(page, 12).locator(".cal-card")).toContainText("6:00 PM");
    await timed.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".peek")).toContainText("6:00 PM");
    await closePeek(page);

    const noDate = page.getByRole("button", { name: /^No date/ });
    await expect(noDate).toContainText("(1)");
    await noDate.click();
    await expect(page.getByText("Drag to the calendar to add a date")).toBeVisible();
    await page.getByRole("menuitem", { name: "Undated" }).dragTo(cell(page, 8));
    await expect(cell(page, 8).locator(".cal-card")).toContainText("Undated");
    await expect(noDate).toContainText("(0)");
    await page.keyboard.press("Escape");

    await page.locator(".cal-by").getByRole("button", { name: /Due/ }).click();
    await page.getByRole("menuitem", { name: "Other" }).click();
    await expect(cell(page, 20).locator(".cal-card")).toContainText("Timed row");
    await expect(cell(page, 12).locator(".cal-card")).toHaveCount(0);

    await page.getByRole("tab", { name: "Table" }).click();
    await expect(page.locator(".t-head .t-hname")).toHaveText(["Name", "Due", "Other"]);
    await deleteProperty(page, "Other");
    await deleteProperty(page, "Due");
    await page.getByRole("tab", { name: "Calendar" }).click();
    await expect(page.getByText("Pick a date property")).toBeVisible();
    await expect(page.locator(".cal-card")).toHaveCount(0);
    await page.getByRole("button", { name: "+ Add a date property" }).click();
    await cell(page, 9).hover();
    await cell(page, 9).getByRole("button", { name: "New page on this day" }).click();
    await expect(page.getByRole("textbox", { name: "Row title" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(cell(page, 9).locator(".cal-card")).toHaveCount(1);
    await expect(page.locator(".db-notice")).toHaveCount(0);
  });

  test("board: drop below a short column, keyboard open, deleted group property", async ({ page, context }) => {
    const db = await setup(page, context, "cuj54board");
    const status = await addProperty(page, "Stage", "Status");
    const [first, second] = status.config.options ?? [];
    if (first === undefined || second === undefined) throw new Error("status has no options");
    for (const name of ["One", "Two", "Three", "Four", "Five"]) await addRow({ page, db }, name, { [status.id]: first.id });
    await addRow({ page, db }, "Short", { [status.id]: second.id });
    await addView(page, "Board");

    const column = (name: string) => page.locator(".b-col").filter({ has: page.locator(".b-head", { hasText: name }) });
    const short = column(second.name);
    const columnBox = await short.boundingBox();
    const lastBox = await short.locator(".b-card").boundingBox();
    if (columnBox === null || lastBox === null) throw new Error("no boxes");
    const below = { x: columnBox.width / 2, y: lastBox.y + lastBox.height + 80 - columnBox.y };
    await page.locator(".b-card", { hasText: "One" }).dragTo(short, { targetPosition: below });
    await expect(short.locator(".b-card", { hasText: "One" })).toHaveCount(1);

    await page.locator(".b-card", { hasText: "Short" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".peek")).toBeVisible();
    await closePeek(page);

    await deleteProperty(page, "Stage");
    await page.getByRole("tab", { name: "Board" }).click();
    await expect(page.getByText("Pick a property to group the board by")).toBeVisible();
    await expect(page.locator(".b-card")).toHaveCount(0);
    await page.getByRole("button", { name: "+ Add a select property" }).click();
    await expect(page.locator(".b-card")).toHaveCount(6);
    await expect(page.locator(".db-notice")).toHaveCount(0);
  });
});
