import { randomUUID } from "node:crypto";
import { type BrowserContext, type Locator, type Page, expect, test } from "@playwright/test";
import { type SignedIn, signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

const MONTH = new Date().toISOString().slice(0, 7);
const DAY = `${MONTH}-14`;
const DAY_NAME = `${new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(new Date(`${DAY}T12:00:00Z`))} 14`;
const TITLE = "Review budget planQ4";

function apiHeaders(user: SignedIn): Record<string, string> {
  return {
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  };
}

/** A database with a status and a date, one row in the first status on the 14th, and a board and calendar view. */
async function seed(context: BrowserContext): Promise<string> {
  const user = await signIn(context, { email: uniqueEmail("cuj97"), name: "Mobile Board" });
  const base = `/api/v1/workspaces/${user.workspaceId}`;
  const post = async <T>(path: string, data: object): Promise<T> => {
    const res = await context.request.post(`${base}/${path}`, { headers: apiHeaders(user), data });
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()) as T;
  };
  const tree = (await (await context.request.get(`${base}/pages/tree`, { headers: apiHeaders(user) })).json()) as { teams: Array<{ id: string }> };
  const made = await post<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> }>("collections", {
    parent: { type: "team", teamId: tree.teams[0]?.id },
    inline: false,
    title: "Board base",
  });
  const id = made.collection.id;
  const title = made.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  const prop = (name: string, type: string) =>
    post<{ property: { def: { id: string; config: { options?: Array<{ id: string }> } } } }>(`collections/${id}/properties`, { name, type });
  const stage = (await prop("Stage", "status")).property.def;
  const due = (await prop("Due", "date")).property.def.id;
  await post(`collections/${id}/rows`, {
    props: { [title]: [{ text: TITLE }], [stage.id]: stage.config.options?.[0]?.id, [due]: { start: DAY } },
  });
  const view = (name: string, type: string, config: object) => post(`collections/${id}/views`, { name, type, config });
  await view("Board", "board", { visible: [title], group: { propertyId: stage.id, hideEmpty: false, sort: "manual" } });
  await view("Calendar", "calendar", { visible: [title], calendarBy: due });
  return `/u/${user.accountIndex}/w/${user.slug}/p/${id}`;
}

async function openView(page: Page, database: string, name: string): Promise<void> {
  await page.goto(database);
  await page.locator(".view-pill").tap();
  await page.locator(".sheet").getByText(name, { exact: true }).tap();
  await expect(page.locator(".view-pill")).toContainText(name);
  await expect(page.locator(".sheet:visible")).toHaveCount(0);
}

async function expectTouchSized(target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(43.5);
  expect(box.height).toBeGreaterThanOrEqual(43.5);
}

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-97 mobile board and calendar, ${name}`, () => {
    test.use({ ...device, timezoneId: "UTC" });
    test.setTimeout(90_000);

    test("calendar: compact month, selected day's agenda, new row on it", async ({ page, context }) => {
      await openView(page, await seed(context), "Calendar");
      await expect(page.locator(".cal-mini-day").first()).toBeVisible();
      expect((await page.locator(".cal-mini-day").first().boundingBox())!.height).toBe(52);
      await expect(page.locator(".cal-card")).toHaveCount(0);
      for (const label of ["Previous month", "Next month"]) await expectTouchSized(page.getByRole("button", { name: label }));
      await expectTouchSized(page.getByRole("button", { name: "Today", exact: true }));
      await expectTouchSized(page.getByRole("button", { name: /^No date/ }));

      const day = page.getByRole("button", { name: DAY_NAME, exact: true });
      await expect(day.locator(".cal-dot")).toHaveCount(1);
      await day.tap();
      await expect(day).toHaveAttribute("aria-pressed", "true");
      const row = page.locator(".cal-agenda-row", { hasText: TITLE });
      expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(56);
      expect(await row.locator(".cal-agenda-title").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

      await row.tap();
      await expect(page).toHaveURL(/[?&]peek=/);
      await expect(page.getByRole("menu")).toHaveCount(0);
      await page.goBack();
      await expect(page).not.toHaveURL(/[?&]peek=/);

      await page.getByRole("button", { name: DAY_NAME, exact: true }).tap();
      await page.getByRole("button", { name: `New on ${DAY_NAME}` }).tap();
      await expect(page.getByRole("textbox", { name: "Row title" })).toBeFocused();
      await page.keyboard.type("Added");
      await page.keyboard.press("Enter");
      await expect(page.locator(".cal-agenda-row", { hasText: "Added" })).toBeVisible();
      await expect(page.getByRole("button", { name: DAY_NAME, exact: true }).locator(".cal-dot")).toHaveCount(2);

      // Today moves the selection back, even without leaving the month.
      const today = Number(new Date().toISOString().slice(8, 10));
      const mini = page.locator(".cal-mini-day:not(.out)");
      await mini.nth(today === 1 ? 1 : 0).tap();
      await page.getByRole("button", { name: "Today", exact: true }).tap();
      await expect(mini.nth(today - 1)).toHaveAttribute("aria-pressed", "true");
      expect(await noOverflow(page)).toBe(true);
    });

    test("board: snapping columns, and a card moves to another group from its sheet", async ({ page, context }) => {
      await openView(page, await seed(context), "Board");
      const column = (heading: string) => page.locator(".b-col").filter({ has: page.locator(".b-head", { hasText: heading }) });
      const card = page.locator(".b-card", { hasText: TITLE });
      await expect(card).toBeVisible();
      const width = Math.max(page.viewportSize()!.width * 0.85, 260);
      expect((await page.locator(".b-col").first().boundingBox())!.width).toBeCloseTo(width, 0);
      expect(await page.locator(".view-board").evaluate((el) => getComputedStyle(el).scrollSnapType)).toBe("x");

      const actions = card.getByRole("button", { name: "Card actions" });
      await expectTouchSized(actions);
      await actions.tap();
      await page.getByRole("menuitem", { name: "Move to group…" }).tap();
      await page.getByRole("menuitem", { name: "In progress" }).tap();
      await expect(column("In progress").locator(".b-card", { hasText: TITLE })).toHaveCount(1);
      await expect(page.locator(".sheet:visible")).toHaveCount(0);
      await expect(page).not.toHaveURL(/[?&]peek=/);
      expect(await noOverflow(page)).toBe(true);

      // A long press opens the same sheet, and the click that follows does not open the row.
      const moved = column("In progress").locator(".b-card");
      await moved.scrollIntoViewIfNeeded();
      const box = (await moved.boundingBox())!;
      const touch = { pointerType: "touch", clientX: box.x + 20, clientY: box.y + 20, bubbles: true };
      await moved.dispatchEvent("pointerdown", touch);
      await expect(page.locator(".b-ghost")).toBeVisible();
      await moved.dispatchEvent("pointerup", touch);
      await expect(page.getByRole("menuitem", { name: "Move to group…" })).toBeVisible();
      await moved.dispatchEvent("click");
      await expect(page).not.toHaveURL(/[?&]peek=/);
    });
  });
}

test.describe("CUJ-97 touch screen wider than a phone", () => {
  test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true, timezoneId: "UTC" });
  test.setTimeout(90_000);

  test("a tap on the centre of a calendar card opens the row, not its hidden menu", async ({ page, context }) => {
    const database = await seed(context);
    await page.goto(database);
    await page.getByRole("tab", { name: "Calendar" }).tap();
    const card = page.locator(".cal-card", { hasText: TITLE });
    await expect(card.getByRole("button", { name: "Card actions", includeHidden: true })).toBeHidden();
    await card.tap();
    await expect(page).toHaveURL(/[?&]peek=/);
    await expect(page.getByRole("menu")).toHaveCount(0);
  });

  test("a long press on a calendar or board card opens its menu on screen", async ({ page, context }) => {
    await page.goto(await seed(context));
    for (const [tab, selector] of [["Calendar", ".cal-card"], ["Board", ".b-col .b-card"]] as const) {
      await page.getByRole("tab", { name: tab }).tap();
      const card = page.locator(selector, { hasText: TITLE });
      const box = (await card.boundingBox())!;
      const touch = { pointerType: "touch", clientX: box.x + 20, clientY: box.y + 10, bubbles: true };
      await card.dispatchEvent("pointerdown", touch);
      const menu = page.getByRole("menu");
      // A board card lifts first and opens its menu on release; a calendar card opens it while held.
      if (tab === "Board") {
        await expect(page.locator(".b-ghost")).toBeVisible();
        await card.dispatchEvent("pointerup", touch);
      }
      await expect(menu).toBeVisible();
      await expect(menu).toBeInViewport({ ratio: 1 });
      if (tab !== "Board") await card.dispatchEvent("pointerup", touch);
      await card.dispatchEvent("click");
      await expect(page).not.toHaveURL(/[?&]peek=/);
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    }
  });
});

test.describe("CUJ-97 desktop", () => {
  test.use({ viewport: { width: 1300, height: 850 }, timezoneId: "UTC" });

  test("the month keeps its cards and the board its 276px columns and hover actions", async ({ page, context }) => {
    const database = await seed(context);
    await page.goto(database);
    await page.getByRole("tab", { name: "Calendar" }).click();
    await expect(page.locator(".cal-card", { hasText: TITLE })).toBeVisible();
    await expect(page.locator(".cal-mini, .cal-agenda")).toHaveCount(0);
    expect((await page.getByRole("button", { name: "Next month" }).boundingBox())!.width).toBeLessThan(40);

    await page.getByRole("tab", { name: "Board" }).click();
    const card = page.locator(".b-card", { hasText: TITLE });
    await expect(card).toHaveAttribute("draggable", "true");
    expect((await page.locator(".b-col").first().boundingBox())!.width).toBe(276);
    await expect(card.locator(".b-card-menu")).toHaveCSS("opacity", "0");
    await card.hover();
    await card.getByRole("button", { name: "Card actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Open in peek" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Move to group…" })).toHaveCount(0);
  });
});
