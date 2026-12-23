// CUJ 16, empty states: every surface has a designed empty state and a working call to action,
// on desktop, Pixel 7 and iPhone 14 (tap), readable in light and dark. Text-only checks already in e2e/cuj
// (40 "Trash is empty", 78 inbox rows, 75 settings dialogs) are not the point here: this checks the CTA.
import { randomUUID } from "node:crypto";
import { expect as base, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

const expect = base.configure({ timeout: 20_000 }); // loaded machine
const SHOTS = process.env["CUJ16_SHOTS"];
const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;

interface World {
  n: number;
  userId: string;
  home: string; // /u/:n/w/:slug of a brand-new team workspace
  personal: string;
  workspaceId: string;
}

interface ViewSpec {
  base: string;
  name: string;
  type: string;
  config?: object;
}

type Press = (target: Locator) => Promise<void>;

async function api<T>(context: BrowserContext, w: { n: number; userId: string }, { method, path, data }: { method: "get" | "post"; path: string; data?: object }): Promise<T> {
  const headers = { Origin: origin, "X-TN-Account": String(w.n), "X-TN-User": w.userId, "X-TN-Mutation-Id": randomUUID(), "Idempotency-Key": randomUUID() };
  const res = await context.request[method](path, { headers, ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

async function world(context: BrowserContext): Promise<World> {
  const a = await signIn(context, { email: uniqueEmail("c16"), name: "Empty Tester" });
  const me = { n: a.accountIndex, userId: a.userId };
  const { workspace } = await api<{ workspace: { id: string; slug: string } }>(context, me, { method: "post", path: "/api/v1/workspaces", data: {
    name: `Empty ${randomUUID().slice(0, 6)}`,
  } });
  return { ...me, workspaceId: workspace.id, home: `/u/${me.n}/w/${workspace.slug}`, personal: `/u/${me.n}/w/${a.slug}` };
}

async function database(context: BrowserContext, w: World, title: string): Promise<{ id: string; base: string; titleId: string }> {
  const tree = await api<{ teams: { id: string; kind: string }[] }>(context, w, { method: "get", path: `/api/v1/workspaces/${w.workspaceId}/pages/tree` });
  const teamId = tree.teams.find((t) => t.kind !== "personal")?.id;
  const root = `/api/v1/workspaces/${w.workspaceId}/collections`;
  const made = await api<{ collection: { id: string }; properties: { def: { id: string; type: string } }[] }>(context, w, { method: "post", path: root, data: {
    parent: { type: "team", teamId }, inline: false, title,
  } });
  const titleId = made.properties.find((p) => p.def.type === "title")!.def.id;
  return { id: made.collection.id, base: `${root}/${made.collection.id}`, titleId };
}

async function property(context: BrowserContext, w: World, { base, name, type, config }: ViewSpec): Promise<string> {
  const made = await api<{ property: { def: { id: string } } }>(context, w, { method: "post", path: `${base}/properties`, data: { name, type, ...(config ? { config } : {}) } });
  return made.property.def.id;
}

async function view(context: BrowserContext, w: World, { base, name, type, config }: ViewSpec): Promise<string> {
  const made = await api<{ view: { config: { id: string } } }>(context, w, { method: "post", path: `${base}/views`, data: { name, type, ...(config ? { config } : {}) } });
  return made.view.config.id;
}

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/${test.info().title.split(" ")[0]}-${name}.png`, animations: "disabled" });
}

/** WCAG contrast of the element's text against the first opaque background behind it. */
function contrast(target: Locator): Promise<number> {
  return target.evaluate((el) => {
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const rgba = (c: string): number[] => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = c;
      canvas.fillRect(0, 0, 1, 1);
      return [...canvas.getImageData(0, 0, 1, 1).data];
    };
    let bg = [255, 255, 255];
    const chain: Element[] = [];
    for (let node: Element | null = el; node !== null; node = node.parentElement) chain.unshift(node);
    for (const node of chain) {
      const [r, g, b, a] = rgba(getComputedStyle(node).backgroundColor);
      bg = [r!, g!, b!].map((v, i) => (v * a! + bg[i]! * (255 - a!)) / 255);
    }
    const [r, g, b, a] = rgba(getComputedStyle(el).color);
    const fg = [r!, g!, b!].map((v, i) => (v * a! + bg[i]! * (255 - a!)) / 255);
    const lum = (c: number[]) => {
      const [x, y, z] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * x! + 0.7152 * y! + 0.0722 * z!;
    };
    const [hi, lo] = [lum(fg), lum(bg)].sort((p, q) => q - p);
    return (hi! + 0.05) / (lo! + 0.05);
  });
}

/** The empty message is visible, and legible in light and dark. */
async function readable(page: Page, message: Locator, name: string): Promise<void> {
  await expect(message, `${name}: empty message`).toBeVisible();
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    // Guard against a vacuous dark pass: the app must really have switched theme.
    await expect(page.locator("html"), `${name}: ${scheme} theme applied`).toHaveAttribute("data-theme", scheme);
    await expect.poll(() => page.evaluate(() => {
      const [r, g, b] = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g)!.map(Number);
      return (r! + g! + b!) / 3 < 128 ? "dark" : "light";
    }), { message: `${name}: ${scheme} page background` }).toBe(scheme);
    await expect.poll(() => contrast(message), { message: `${name}: ${scheme} contrast` }).toBeGreaterThanOrEqual(2); // --text-3, Notion's muted ink, is about 2.5
    await shot(page, `${name}-${scheme}`);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/** A designed empty state sits in the page's content column, in line with the database title. */
async function aligned(page: Page, message: Locator): Promise<void> {
  const title = await page.getByText(/^(Board|Calendar) empty$/).last().boundingBox();
  const box = await message.boundingBox();
  expect.soft(box!.x, "empty message starts inside the page column, not at its edge").toBeGreaterThanOrEqual(title!.x - 8);
}

async function filteredEmptyState(page: Page): Promise<void> {
  await expect.soft(page.locator(".view-body").getByText(/no (pages|results|rows|matches)|nothing matches/i).first(), "filtered-to-nothing message").toBeVisible({ timeout: 3_000 });
  await expect.soft(page.getByRole("button", { name: /(clear|reset|remove) (all )?filters?/i }).first(), "Clear filters call to action").toBeVisible({ timeout: 3_000 });
}

const pageUrl = /\/p\/[^/?]+/;
const devices = [
  { label: "desktop", use: { viewport: { width: 1280, height: 850 } }, mobile: false },
  { label: "pixel7", use: pixel7, mobile: true },
  { label: "iphone14", use: iphone14, mobile: true },
];

for (const device of devices) {
  test.describe(`CUJ-16 ${device.label}`, () => {
    test.use(device.use);
    test.setTimeout(120_000);

    const press: Press = (target) => (device.mobile ? target.tap({ timeout: 10_000 }) : target.click({ timeout: 10_000 }));
    const sidebar = (page: Page) => page.getByRole("navigation", { name: "Sidebar" });
    const openDrawer = (page: Page) => press(page.getByRole("button", { name: "Open sidebar" }));
    async function openNav(page: Page): Promise<void> {
      if (device.mobile) await openDrawer(page);
      await expect(sidebar(page).getByRole("button", { name: "New page in General" })).toBeVisible();
    }
    async function newPage(page: Page, w: World): Promise<void> {
      await page.goto(w.home);
      await openNav(page);
      await press(sidebar(page).getByRole("button", { name: "New page in General" }));
      await expect(page).toHaveURL(pageUrl);
      await expect(page.locator(".page-body .bn-editor")).toHaveAttribute("contenteditable", "true");
    }
    async function openDb(page: Page, w: World, id: string): Promise<void> {
      await page.goto(`${w.home}/p/${id}`);
      await expect(page.locator(".view-tools")).toBeVisible();
    }

    test(`${device.label} home of a brand-new workspace`, async ({ page, context }) => {
      const w = await world(context);
      await page.goto(w.home);
      const home = page.locator(".home");
      await readable(page, home.locator("p"), "home");
      const cta = home.getByRole("button", { name: /new page|create/i }).or(home.getByRole("link", { name: /new page|create/i }));
      await expect(cta.first(), "Home has a New page call to action").toBeVisible({ timeout: 3_000 });
      await press(cta.first());
      await expect(page).toHaveURL(pageUrl);
    });

    test(`${device.label} empty teamspace and Private sections`, async ({ page, context }) => {
      const w = await world(context);
      await page.goto(w.home);
      await openNav(page);
      await shot(page, "sidebar");
      const general = sidebar(page).locator(".sb-team-section").filter({ has: page.getByRole("button", { name: "New page in General" }) });
      const priv = sidebar(page).getByTestId("private-section");
      for (const [name, section] of [["teamspace", general], ["private", priv]] as const) {
        await expect(section, `${name} section`).toBeVisible();
        // Anywhere in the section, in visible text: the row may live outside .sb-children.
        await expect.soft(section, `empty ${name} section says so instead of a blank gap`).toContainText(
          /no pages|add a page|new page|nothing/i, { timeout: 3_000, useInnerText: true });
      }
      await press(priv.getByRole("button", { name: /^New page in/ }));
      await expect(page, "Private + creates a page").toHaveURL(pageUrl);
      const first = page.url();
      if (device.mobile) await openDrawer(page);
      await press(general.getByRole("button", { name: "New page in General" }));
      await expect.poll(() => page.url(), { message: "teamspace + creates a page" }).not.toBe(first);
    });

    test(`${device.label} favorites: hidden when empty, appears from the page menu`, async ({ page, context }) => {
      const w = await world(context);
      await page.goto(w.home);
      await openNav(page);
      // Notion hides an empty Favorites section entirely; no bare header is allowed.
      await expect(sidebar(page).getByText("Favorites", { exact: true })).toHaveCount(0);
      await press(sidebar(page).getByRole("button", { name: "New page in General" }));
      await expect(page).toHaveURL(pageUrl);
      const direct = page.getByRole("button", { name: /add to favorites/i });
      await expect(direct.or(page.getByRole("button", { name: "Page actions" })).first()).toBeVisible();
      if (await direct.isVisible()) await press(direct);
      else {
        await press(page.getByRole("button", { name: "Page actions" }));
        await press(page.getByRole("menuitem", { name: /add to favorites/i }));
      }
      if (device.mobile) {
        await openDrawer(page);
      }
      await expect(sidebar(page).getByText("Favorites", { exact: true })).toBeVisible();
    });

    test(`${device.label} empty page shows the writing placeholder`, async ({ page, context }) => {
      const w = await world(context);
      await newPage(page, w);
      const editor = page.locator(".page-body .bn-editor");
      const placeholder = () =>
        editor.evaluate((root) =>
          [root, ...root.querySelectorAll("*")]
            .flatMap((el) => ["::before", "::after"].map((p) => getComputedStyle(el, p).content))
            .filter((c) => c !== "none" && c !== "normal" && c !== '""')
            .join(" "),
        );
      await shot(page, "empty-page-title-focused");
      // The prompt follows the caret, as in Notion (spec 133): none while the title has focus.
      await expect(page.getByLabel("Page title")).toBeFocused();
      await expect.poll(placeholder, { message: "no body placeholder while the title has focus" }).not.toMatch(/write/i);
      await press(editor.locator(".bn-inline-content").first());
      await expect.poll(placeholder, { message: "placeholder in the focused empty body" }).toMatch(device.mobile ? /type \/ for blocks/ : /press '\/' for commands/);
      await shot(page, "empty-page-body-focused");
      await page.keyboard.type("hello");
      await expect(editor).toContainText("hello");
      await expect.poll(placeholder).not.toMatch(/write/i);
    });

    test(`${device.label} database with no rows`, async ({ page, context }) => {
      const w = await world(context);
      const db = await database(context, w, "No rows");
      await openDb(page, w, db.id);
      await expect(page.locator(".t-row.t-body")).toHaveCount(0);
      const add = page.locator("button.t-new");
      await readable(page, add, "db-empty");
      await press(add);
      await expect(page.locator(".t-row.t-body"), "New page adds a row").toHaveCount(1);
    });

    test(`${device.label} table view filtered to nothing`, async ({ page, context }) => {
      const w = await world(context);
      const db = await database(context, w, "Filtered");
      await openDb(page, w, db.id);
      await press(page.locator("button.t-new"));
      await expect(page.locator(".t-row.t-body")).toHaveCount(1);
      await page.keyboard.type("Alpha");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Escape");
      await page.goto(`${w.home}/p/${db.id}`);
      await press(page.locator(".view-tools").getByRole("button", { name: "Filter", exact: true }));
      await press(page.getByRole("menuitem", { name: "Name", exact: true }).or(page.getByRole("button", { name: "Name", exact: true })).last());
      const value = page.getByRole("textbox", { name: /value/i }).or(page.locator(".rules input[type=text], .rules input:not([type])")).last();
      await expect(value).toBeVisible();
      await value.fill("zzz-no-match");
      await value.press("Enter");
      await expect(page.locator(".t-row.t-body"), "filter matches nothing").toHaveCount(0);
      await page.keyboard.press("Escape");
      await shot(page, "db-filtered");
      await filteredEmptyState(page);
      await expect(page.locator("button.t-new")).toBeVisible();
    });

    // "A view whose filter matches nothing" means: every layout, not only the ungrouped table.
    for (const layout of ["board", "grouped table", "calendar"] as const) {
      test(`${device.label} ${layout} view filtered to nothing`, async ({ page, context }) => {
        const w = await world(context);
        const db = await database(context, w, "Filtered");
        const todo = { id: randomUUID(), name: "Todo", color: "blue" };
        const done = { id: randomUUID(), name: "Done", color: "green" };
        const stage = await property(context, w, { base: db.base, name: "Stage", type: "select", config: { options: [todo, done] } });
        const due = await property(context, w, { base: db.base, name: "Due", type: "date" });
        // The browser's local day: a phone calendar lists the selected (local) day, and UTC lags it after midnight.
        const today = new Date().toLocaleDateString("en-CA");
        await api(context, w, { method: "post", path: `${db.base}/rows`, data: { props: { [db.titleId]: [{ text: "Alpha" }], [stage]: todo.id, [due]: { start: today } } } });
        const shape = {
          visible: [db.titleId],
          ...(layout === "calendar" ? { calendarBy: due } : { group: { propertyId: stage, hideEmpty: false, sort: "manual" } }),
        };
        const type = layout === "grouped table" ? "table" : layout;
        const none = { type: "group", operator: "and", filters: [{ type: "property", propertyId: db.titleId, operator: "string_contains", value: { type: "exact", value: "zzz-no-match" } }] };
        const all = await view(context, w, { base: db.base, name: "Unfiltered", type, config: shape });
        const filtered = await view(context, w, { base: db.base, name: "Nothing", type, config: { ...shape, filter: none } });
        const body = page.locator(".view-body");
        const card = body.getByText("Alpha", { exact: true });
        await page.goto(`${w.home}/p/${db.id}?v=${all}`);
        await expect(card, "the row shows without the filter").toBeVisible();
        await page.goto(`${w.home}/p/${db.id}?v=${filtered}`);
        await expect(page.locator(layout === "board" ? ".b-col" : layout === "calendar" ? ".cal-grid-wrap" : ".table.grouped").first()).toBeVisible();
        await expect(card, "filter matches nothing").toHaveCount(0);
        await shot(page, `${layout.replace(" ", "-")}-filtered`);
        await filteredEmptyState(page);
      });
    }

    test(`${device.label} board: an empty column offers New page`, async ({ page, context }) => {
      const w = await world(context);
      const db = await database(context, w, "Board column");
      const todo = { id: randomUUID(), name: "Todo", color: "blue" };
      const done = { id: randomUUID(), name: "Done", color: "green" };
      const stage = await property(context, w, { base: db.base, name: "Stage", type: "select", config: { options: [todo, done] } });
      await api(context, w, { method: "post", path: `${db.base}/rows`, data: { props: { [db.titleId]: [{ text: "Alpha" }], [stage]: todo.id } } });
      const board = await view(context, w, { base: db.base, name: "Board", type: "board", config: { visible: [db.titleId], group: { propertyId: stage, hideEmpty: false, sort: "manual" } } });
      await page.goto(`${w.home}/p/${db.id}?v=${board}`);
      const column = (name: string) => page.locator(".b-col").filter({ has: page.locator(".b-head").getByText(name, { exact: true }) });
      const cards = column("Done").locator(".b-cards > :not(button)");
      await expect(column("Todo").locator(".b-cards > :not(button)")).toHaveCount(1);
      await expect(cards, "Done column holds no cards").toHaveCount(0);
      await expect(column("Done").locator(".b-count")).toHaveText("0");
      const add = column("Done").getByRole("button", { name: "New page", exact: true });
      await add.scrollIntoViewIfNeeded();
      await readable(page, add, "board-empty-column");
      await press(add);
      await expect(cards, "column New page adds a card to that column").toHaveCount(1);
      // The title field takes focus once the row exists; the reload must not outrun its save.
      await expect(column("Done").locator(".row-title-input")).toBeFocused();
      // Registered before typing: autosave may PATCH the whole title before Enter.
      const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/rows/") && (r.request().postData()?.includes("Beta") ?? false) && r.ok());
      await page.keyboard.type("Beta");
      await page.keyboard.press("Enter");
      await saved;
      await page.reload();
      await expect(column("Done").getByText("Beta", { exact: true }), "the card persisted in Done").toBeVisible();
    });

    test(`${device.label} board with an option-less select: setup, then columns`, async ({ page, context }) => {
      const w = await world(context);
      const db = await database(context, w, "Board empty");
      const id = await view(context, w, { base: db.base, name: "Board", type: "board" });
      await page.goto(`${w.home}/p/${db.id}?v=${id}`);
      await expect(page.locator(".view-tools")).toBeVisible();
      const cta = page.getByRole("button", { name: /add a select property/i });
      const setup = page.locator(".empty-view");
      await expect(setup.or(page.locator(".b-col").first())).toBeVisible();
      await shot(page, "board-first");
      if (await setup.isVisible()) {
        await readable(page, setup.locator("div").first(), "board-setup");
        await aligned(page, setup.locator("div").first());
        await press(cta);
      }
      const column = page.locator(".b-col").first();
      await expect(column).toBeVisible();
      await expect(page.locator(".b-col .b-cards > :not(button)")).toHaveCount(0);
      const add = column.getByRole("button", { name: "New page", exact: true });
      await readable(page, add, "board-columns");
      await press(add);
      await expect(page.locator(".b-col .b-cards > :not(button)"), "column CTA adds a card").toHaveCount(1);
    });

    test(`${device.label} calendar: unset date, then empty month`, async ({ page, context }) => {
      const w = await world(context);
      const db = await database(context, w, "Calendar empty");
      const id = await view(context, w, { base: db.base, name: "Calendar", type: "calendar" });
      await page.goto(`${w.home}/p/${db.id}?v=${id}`);
      await expect(page.locator(".view-tools")).toBeVisible();
      const cta = page.getByRole("button", { name: /add a date property/i });
      const setup = page.locator(".empty-view");
      await expect(setup.or(page.locator(".cal-grid-wrap"))).toBeVisible();
      if (await setup.isVisible()) {
        await readable(page, setup.locator("div").first(), "calendar-setup");
        await aligned(page, setup.locator("div").first());
        await press(cta);
      }
      await expect(page.locator(".cal-grid-wrap")).toBeVisible();
      await shot(page, "calendar-month");
      // The month grid is the empty state. Desktop adds on a day (hover); a phone uses the toolbar's New.
      if (device.mobile) {
        await press(page.locator(".view-tools").getByRole("button", { name: "New", exact: true }));
        await expect(page.getByRole("button", { name: /no date\s*\(1\)/i }).or(page.locator(".cal-grid-wrap").getByText(/untitled/i)).or(page.getByRole("dialog")).first(), "New adds an item").toBeVisible();
      } else {
        const cell = page.locator(".cal-grid > *").nth(10);
        await cell.hover();
        await press(cell.getByRole("button", { name: "New page on this day" }));
        await expect(page.locator(".cal-grid-wrap").getByText(/untitled/i).or(page.locator(".cal-grid input")).first(), "day CTA adds an item").toBeVisible();
      }
    });

    test(`${device.label} search with no results and no recents`, async ({ page, context }) => {
      const w = await world(context);
      await page.goto(w.home);
      await openNav(page);
      await press(sidebar(page).getByRole("button", { name: /^Search/ }).or(sidebar(page).getByRole("link", { name: /^Search/ })).first());
      const box = page.getByRole("combobox", { name: "Search" });
      await expect(box).toBeVisible();
      const empty = page.locator(".search-modal__empty");
      await readable(page, empty, "search-recents");
      await box.fill("qqzzxxnomatch");
      await expect(empty).toHaveText(/no results/i);
      await readable(page, empty, "search-none");
      // With a narrowing filter on, the call to action is to reset it (Notion shows no other action here).
      await press(page.getByRole("button", { name: "Title only" }));
      await expect(empty).toHaveText(/no results/i);
      await press(page.getByRole("group", { name: "Search filters" }).getByRole("button", { name: "Clear", exact: true }));
      await expect(page.getByRole("button", { name: "Title only" })).toHaveAttribute("aria-pressed", "false");
    });

    test(`${device.label} empty inbox and unread filter`, async ({ page, context }) => {
      const w = await world(context);
      await page.goto(w.home);
      await openNav(page);
      await press(sidebar(page).getByRole("button", { name: /^Inbox/ }));
      const panel = page.getByRole(device.mobile ? "dialog" : "complementary", { name: "Inbox" });
      const empty = panel.locator(".inbox-panel__empty");
      await expect(empty).toHaveText("You're all caught up");
      await readable(page, empty, "inbox");
      const unread = panel.getByRole("button", { name: "Unread", exact: true });
      await press(unread);
      await expect(empty).toHaveText("No unread notifications");
      await press(device.mobile ? panel.getByRole("button", { name: "All", exact: true }) : unread);
      await expect(empty).toHaveText("You're all caught up");
    });

    test(`${device.label} no comments: open and resolved`, async ({ page, context }) => {
      const w = await world(context);
      await newPage(page, w);
      const open = page.getByRole("button", { name: /^Comments/ });
      await expect(open.or(page.getByRole("button", { name: "Page actions" })).first()).toBeVisible();
      if (await open.first().isVisible()) await press(open.first());
      else {
        await press(page.getByRole("button", { name: "Page actions" }));
        await press(page.getByRole("menuitem", { name: /comments/i }));
      }
      const panel = page.getByRole("complementary", { name: "Comments" });
      const message = panel.locator(".comments-panel__status");
      await expect(message).toHaveText("No open comments");
      await readable(page, message, "comments");
      const composer = panel.getByRole("textbox").first();
      await expect(composer, "composer is the call to action").toBeVisible();
      await press(panel.getByRole("tab", { name: /resolved/i }).or(panel.getByRole("button", { name: /resolved/i })).first());
      await expect(message).toHaveText("No resolved comments");
      await press(panel.getByRole("tab", { name: /open/i }).or(panel.getByRole("button", { name: /^open/i })).first());
      await press(composer);
      await page.keyboard.type("first comment");
      await press(panel.getByRole("button", { name: /^(send|post|comment)/i }).first());
      await expect(panel.getByText("first comment")).toBeVisible();
      await expect(message).toHaveCount(0);
    });

    test(`${device.label} empty trash and trash search`, async ({ page, context }) => {
      const w = await world(context);
      await page.goto(w.home);
      await openNav(page);
      await press(sidebar(page).getByRole("link", { name: "Trash", exact: true }).or(sidebar(page).getByRole("button", { name: "Trash", exact: true })));
      const message = page.locator(".trash-panel__status");
      await expect(message).toHaveText("Trash is empty.");
      await expect(page.locator(".trash-panel__hint")).toContainText("30 days");
      await readable(page, message, "trash");
      await page.getByRole("searchbox", { name: "Search trash" }).fill("zzz");
      await expect(message).toHaveText("No pages match your search.");
    });

    test(`${device.label} personal workspace members offers Create workspace`, async ({ page, context }) => {
      const w = await world(context);
      await page.goto(`${w.personal}/settings/members`);
      const note = page.locator(".members-tab__personal");
      await readable(page, note.locator("p"), "members-personal");
      await press(note.getByRole("button", { name: "Create workspace" }));
      await expect(page.getByRole("dialog", { name: "Create workspace" })).toBeVisible();
    });

    test(`${device.label} no invites offers Invite member`, async ({ page, context }) => {
      const w = await world(context);
      await page.goto(`${w.home}/settings/members`);
      const message = page.getByText("No pending invitations.");
      await readable(page, message, "invites");
      await press(page.getByRole("button", { name: "Invite member" }));
      await expect(page.getByRole("dialog", { name: /invit/i })).toBeVisible();
    });

    test(`${device.label} no API tokens offers New token`, async ({ page, context }) => {
      const w = await world(context);
      await page.goto(`${w.home}/settings/api-tokens`);
      await readable(page, page.getByText("No active tokens."), "tokens");
      await press(page.getByRole("button", { name: "New token" }));
      // Settings is itself a dialog ("API tokens"): look for the one opened over it.
      const settingsNav = page.getByRole("navigation", { name: "Settings sections" });
      await expect(page.getByRole("dialog", { name: /token/i }).filter({ hasNot: settingsNav })).toBeVisible();
    });

    test(`${device.label} no connections explains how to connect`, async ({ page, context }) => {
      const w = await world(context);
      const meta = (await (await context.request.get("/api/v1/meta")).json()) as { capabilities: { mcp?: boolean } };
      await page.goto(`${w.home}/settings/connections`);
      // Plain-http origins serve no MCP (McpGate): the empty state is the way to get it.
      if (meta.capabilities.mcp === false) {
        await readable(page, page.getByText(/Open Qotion over HTTPS to use connected apps/), "connections-insecure");
        return;
      }
      await readable(page, page.getByText("No connected apps."), "connections");
      const tab = page.locator(".connections-tab");
      await expect.soft(
        tab.getByRole("button", { name: /connect|copy/i }).or(tab.getByRole("link", { name: /connect|how|learn|set up/i })).or(tab.getByText(/\/mcp\b/)).first(),
        "a call to action or the MCP server URL",
      ).toBeVisible({ timeout: 3_000 });
    });
  });
}
