import { randomUUID } from "node:crypto";
import { type Locator, type Page, expect, test } from "@playwright/test";
import { type SignedIn, signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1440, height: 850 }, timezoneId: "UTC" });

interface Property {
  def: { id: string; name: string; type: string; config: { options?: { id: string; name: string }[] } };
}

const MONTH = new Date().toISOString().slice(0, 7);
const LONG = "Confirm the release checklist with the whole team before Friday";
const UNBROKEN = "x".repeat(80);

async function setup(page: Page): Promise<{ user: SignedIn; collection: string; titleId: string }> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj124"), name: "Scroll Reader" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.type("/database");
  const created = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/collections") && r.ok());
  await page.getByRole("option", { name: /Full-page database/i }).first().click();
  const bundle = (await (await created).json()) as { collection: { id: string }; properties: Property[] };
  await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();
  const titleId = bundle.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  return { user, collection: `/api/v1/workspaces/${user.workspaceId}/collections/${bundle.collection.id}`, titleId };
}

async function addProperty(page: Page, name: string, type: string): Promise<Property["def"]> {
  await page.getByRole("button", { name: "+ Property" }).click();
  await expect(page.getByRole("textbox", { name: "New property name" })).toBeFocused();
  await page.keyboard.type(name);
  const created = page.waitForResponse((r) => r.request().method() === "POST" && /\/properties$/.test(r.url()) && r.ok());
  const shown = page.waitForResponse((r) => r.request().method() === "PUT" && /\/views\//.test(r.url()) && r.ok());
  await page.locator(".prop-editor__type-menu").getByRole("button", { name: type, exact: true }).click();
  await shown;
  return ((await (await created).json()) as { property: Property }).property.def;
}

async function addRows(page: Page, db: { user: SignedIn; collection: string; titleId: string }, rows: { title: string; props: Record<string, unknown> }[]) {
  for (const row of rows) {
    const res = await page.request.post(`${db.collection}/rows`, {
      headers: {
        Origin: new URL(page.url()).origin,
        "X-TN-Account": String(db.user.accountIndex),
        "X-TN-User": db.user.userId,
        "Idempotency-Key": randomUUID(),
      },
      data: { props: { [db.titleId]: [{ text: row.title }], ...row.props } },
    });
    expect(res.ok(), await res.text()).toBe(true);
  }
}

async function addView(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: "Add view" }).click();
  await page.getByRole("menuitem", { name: label }).click();
  await expect(page.getByRole("tab", { name: label, selected: true })).toBeVisible();
}

async function box(target: Locator) {
  await expect(target).toBeVisible();
  const found = await target.boundingBox();
  if (found === null) throw new Error("no box");
  return found;
}

/** Scrolls the page scroller (the nearest vertically scrolling ancestor of `inside`) to `top`. */
async function scrollPage(inside: Locator, top: number): Promise<number> {
  return inside.evaluate((el, y) => {
    const scroller = el.closest(".scroller");
    if (scroller === null) throw new Error("no page scroller");
    scroller.scrollTop = y;
    return scroller.getBoundingClientRect().top;
  }, top);
}

test("CUJ-124 board headings and cards stay readable when scrolled, and the peeked card is marked", async ({ page }) => {
  test.setTimeout(150_000);
  const db = await setup(page);
  const status = await addProperty(page, "Workflow", "Status");
  const first = status.config.options?.[0];
  if (first === undefined) throw new Error("status has no options");
  const titles = [UNBROKEN, ...Array.from({ length: 40 }, (_, i) => `Card ${i + 1}`)];
  await addRows(page, db, titles.map((title) => ({ title, props: { [status.id]: first.id } })));
  await addView(page, "Board");
  await expect(page.locator(".b-card")).toHaveCount(41);

  const long = page.locator(".b-card", { hasText: UNBROKEN });
  const icon = await box(long.locator(".row-icon"));
  const name = await box(long.locator(".b-name"));
  expect(Math.abs(icon.y - name.y)).toBeLessThanOrEqual(2);

  const head = page.locator(".b-head", { hasText: first.name });
  const edge = await scrollPage(head, 1500);
  await expect.poll(async () => Math.abs((await box(head)).y - edge)).toBeLessThanOrEqual(2);

  await scrollPage(head, 0);
  await page.locator(".b-card").first().click();
  const peeked = page.locator(".b-card.is-peeked");
  await expect(peeked).toHaveCount(1);
  for (let i = 0; i < 20; i++) await page.getByRole("button", { name: "Next row" }).click();
  await expect(peeked).toHaveCount(1);
  await expect(peeked).toContainText("Card 20");
  await expect(peeked).toBeInViewport({ ratio: 0.9 });
});

test("CUJ-124 calendar cards show their titles, and the month bar and weekdays stay put", async ({ page }) => {
  test.setTimeout(150_000);
  const db = await setup(page);
  const due = await addProperty(page, "Due", "Date");
  const at = (day: number, time = "") => ({ [due.id]: { start: `${MONTH}-${String(day).padStart(2, "0")}${time}` } });
  await addRows(page, db, [
    { title: LONG, props: at(12, "T12:30:00.000Z") },
    ...Array.from({ length: 22 }, (_, i) => ({ title: `Filler number ${i + 1}`, props: at(15) })),
  ]);
  await addView(page, "Calendar");
  await expect(page.locator(".cal-card")).toHaveCount(23);
  await expect(page.locator(".sidebar")).toBeVisible();

  const card = page.locator(".cal-card", { hasText: "Confirm the release" });
  const title = card.locator(".cal-card-name");
  await expect(card).toHaveAttribute("title", LONG);
  await expect(card).toContainText("12:30 PM");
  // Two lines are shown; count the characters that fall inside the clamped box.
  const shown = await title.evaluate((el) => {
    const bottom = el.getBoundingClientRect().bottom;
    const text = el.firstChild;
    if (!(text instanceof Text)) return { chars: 0, lines: 0 };
    const range = document.createRange();
    let chars = 0;
    for (let i = 0; i < text.length; i++) {
      range.setStart(text, i);
      range.setEnd(text, i + 1);
      if (range.getBoundingClientRect().bottom <= bottom + 1) chars++;
    }
    return { chars, lines: el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight) };
  });
  expect(shown.chars).toBeGreaterThanOrEqual(12);
  expect(shown.lines).toBeGreaterThan(1.5);
  // The time comes after the title.
  expect((await box(card.locator(".cal-card-time"))).y).toBeGreaterThan((await box(title)).y);

  const background = (day: Locator) => day.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await background(page.locator(".cal-day.out").first())).not.toBe(await background(page.locator(".cal-day:not(.out):not(.weekend)").first()));

  const sunday = page.locator(".cal-weekdays").getByText("Sun", { exact: true });
  const bar = page.locator(".cal-bar");
  const edge = await scrollPage(bar, 800);
  await expect.poll(async () => Math.abs((await box(bar)).y - edge)).toBeLessThanOrEqual(2);
  await expect(sunday).toBeInViewport();
  expect(Math.abs((await box(page.locator(".cal-weekdays"))).y - (edge + 48))).toBeLessThanOrEqual(2);

  await scrollPage(bar, 0);
  await card.click();
  await expect(card).toHaveClass(/is-peeked/);
  await page.getByRole("button", { name: "Next row" }).click();
  const peeked = page.locator(".cal-card.is-peeked");
  await expect(peeked).toContainText("Filler number 1");
  await expect(peeked).toBeInViewport();
});
