import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { type BrowserContext, expect, test } from "@playwright/test";
import { type SignedIn, signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, openDrawer, pixel7 } from "../helpers/mobile.ts";
import { auditTapTargets } from "../helpers/tapTargets.ts";

const SHOTS = process.env["TAP_SHOTS"];
const SETTINGS = ["appearance", "connections", "api-tokens", "notifications", "account", "members", "teams", "workspace"];

async function seed(context: BrowserContext) {
  const user: SignedIn = await signIn(context, { email: uniqueEmail("cuj104"), name: "Tap Tester" });
  const headers = () => ({
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  });
  const base = `/api/v1/workspaces/${user.workspaceId}`;
  const post = async <T>(path: string, data: object): Promise<T> => {
    const res = await context.request.post(`${base}/${path}`, { headers: headers(), data });
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()) as T;
  };
  const tree = (await (await context.request.get(`${base}/pages/tree`, { headers: headers() })).json()) as { teams: Array<{ id: string }> };
  const made = await post<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }>; views: Array<{ config: { id: string } }> }>("collections", {
    parent: { type: "team", teamId: tree.teams[0]?.id },
    inline: false,
    title: "Tap base",
  });
  const id = made.collection.id;
  const title = made.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  const prop = async (name: string, type: string, config?: object) =>
    (await post<{ property: { def: { id: string } } }>(`collections/${id}/properties`, { name, type, ...(config ? { config } : {}) })).property.def.id;
  const option = randomUUID();
  const options = [{ id: option, name: "One", color: "blue" }, { id: randomUUID(), name: "Two", color: "red" }];
  const stage = await prop("Stage", "select", { options });
  const due = await prop("Due", "date");
  // One property of each other type, so every editor can be audited.
  for (const [label, type] of [["Done", "checkbox"], ["Status", "status"], ["Note", "text"], ["Count", "number"], ["Link", "url"]] as const) {
    await prop(label, type);
  }
  // The browser's calendar day, not UTC's: the calendar lists the local "today".
  const now = new Date();
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  const row = await post<{ row: { id: string } }>(`collections/${id}/rows`, {
    props: { [title]: [{ text: "Launch" }], [stage]: option, [due]: { start: today } },
  });
  await post(`collections/${id}/rows`, { props: { [title]: [{ text: "Follow up" }] } });
  // Anchored like the app's "Add view": an omitted afterViewId puts the new view first, ahead of the default Table.
  const view = async (body: { name: string; type: string; config: object; afterViewId: string | undefined }) =>
    (await post<{ view: { config: { id: string } } }>(`collections/${id}/views`, body)).view.config.id;
  const board = await view({ name: "Board", type: "board", afterViewId: made.views[0]?.config.id, config: { visible: [title], group: { propertyId: stage, hideEmpty: false, sort: "manual" } } });
  await view({ name: "Calendar", type: "calendar", afterViewId: board, config: { visible: [title], calendarBy: due } });
  const ws = `/u/${user.accountIndex}/w/${user.slug}`;
  return { ws, database: `${ws}/p/${id}`, rowId: row.row.id };
}

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-104 mobile tap targets, ${name}`, () => {
    test.use(device);

    test("every visible control has a 44px hit area on every screen and overlay", async ({ page, context }) => {
      test.setTimeout(240_000);
      page.setDefaultTimeout(8_000);
      const failures: string[] = [];
      const exempt = new Set<string>();

      const settle = () =>
        page.evaluate(async () => {
          await Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => null)));
        });
      const check = async (screen: string) => {
        await page.waitForLoadState("networkidle").catch(() => null);
        await settle();
        if (SHOTS && name === "iPhone 14") {
          mkdirSync(SHOTS, { recursive: true });
          await page.screenshot({ path: `${SHOTS}/s34-${screen}.png` });
        }
        const report = await auditTapTargets(page);
        failures.push(...report.offenders.map((line) => `[${screen}] ${line}`));
        for (const line of report.textLinks) exempt.add(`[${screen}] ${line}`);
      };
      /** One screen: a broken path is reported and the walk continues. */
      const screen = async (label: string, open: () => Promise<unknown>) => {
        try {
          await open();
          await check(label);
        } catch (error) {
          failures.push(`[${label}] UNREACHABLE ${String(error).split("\n").slice(0, 3).join(" ")}`);
        }
      };
      const button = (label: string | RegExp) => page.getByRole("button", { name: label, exact: true }).filter({ visible: true }).first();
      const sheetClosed = async () => {
        for (let i = 0; i < 4 && (await page.locator(".sheet:visible, [role=dialog]:visible").count()) > 0; i += 1) {
          await page.keyboard.press("Escape");
          await settle();
        }
      };

      await screen("sign-in", async () => {
        await page.goto("/sign-in");
        await expect(page.locator("input").first()).toBeVisible();
      });

      const { ws, database, rowId } = await seed(context);

      await screen("home", async () => {
        await page.goto(ws);
        await expect(page.locator(".sb-open-btn")).toBeVisible();
      });
      await screen("drawer", async () => {
        await openDrawer(page);
        await expect(page.locator(".sidebar .sb-page").first()).toBeVisible();
      });
      await screen("page", async () => {
        await page.locator(".sidebar").getByRole("button", { name: "New page in General" }).tap();
        await page.waitForURL(/\/p\//);
        await page.locator(".page-title").fill("Tap page");
        await page.keyboard.press("Enter");
        await page.keyboard.type("Some body text");
      });
      await screen("editor-bar", async () => {
        await page.locator(".ProseMirror .bn-inline-content").first().tap();
        await expect(page.locator(".mobile-editor-bar")).toBeVisible();
      });
      await screen("slash-menu", async () => {
        await page.keyboard.press("End");
        await page.keyboard.press("Enter");
        await page.keyboard.type("/");
        await expect(page.locator(".bn-suggestion-menu")).toBeVisible();
      });
      await page.keyboard.press("Escape");
      await page.keyboard.press("Backspace");
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await screen("page-menu", async () => {
        await button("Page actions").tap();
        await expect(page.getByRole("menuitem").first()).toBeVisible();
      });
      await sheetClosed();
      await screen("comments", async () => {
        await button("Page actions").tap();
        await page.getByRole("menuitem", { name: /^Comments/ }).tap();
        const panel = page.getByRole("region", { name: "Comments panel" });
        await expect(panel).toBeVisible();
      });

      await screen("comment-thread", async () => {
        await page.getByRole("region", { name: "Comments panel" }).locator("textarea, [contenteditable=true]").first().fill("A comment");
        await page.keyboard.press("Enter");
        await expect(page.getByRole("region", { name: "Comments panel" }).getByText("A comment")).toBeVisible();
      });

      await screen("db-default", async () => {
        await page.goto(database);
        await expect(page.locator(".view-pill")).toBeVisible();
        await expect(page.getByText("Launch").first()).toBeVisible();
      });
      await screen("view-switcher", async () => {
        await page.locator(".view-pill").tap();
        await expect(button("Actions for Board")).toBeVisible();
      });
      await screen("view-menu", async () => {
        await button("Actions for Board").tap();
        await expect(page.getByRole("menuitem").first()).toBeVisible();
      });
      for (const view of ["Board", "Calendar", "Table"]) {
        await screen(`db-${view.toLowerCase()}`, async () => {
          await page.goto(database);
          await page.locator(".view-pill").tap();
          await page.locator(".sheet").getByText(view, { exact: true }).tap();
          await expect(page.locator(".view-pill")).toContainText(view);
          await expect(page.locator(".sheet:visible")).toHaveCount(0);
        });
      }
      for (const tool of ["Filter", "Sort"]) {
        await screen(tool.toLowerCase().replace(" ", "-"), async () => {
          await page.goto(database);
          await button(tool).tap();
          await expect(page.locator(".sheet").first()).toBeVisible();
        });
      }
      await screen("db-search", async () => {
        await page.goto(database);
        await page.locator(".main").getByRole("button", { name: "Search", exact: true }).tap();
        await expect(page.getByRole("textbox", { name: "Search this view" })).toBeVisible();
      });
      // The longest view name: searching must shrink the pill no further than a thumb's width.
      await screen("db-search-calendar", async () => {
        await page.goto(database);
        await page.locator(".view-pill").tap();
        await page.locator(".sheet").getByText("Calendar", { exact: true }).tap();
        await expect(page.locator(".view-pill")).toContainText("Calendar");
        await expect(page.locator(".sheet:visible")).toHaveCount(0);
        await page.locator(".main").getByRole("button", { name: "Search", exact: true }).tap();
        await expect(page.getByRole("textbox", { name: "Search this view" })).toBeVisible();
        const pill = await page.locator(".view-pill").boundingBox();
        expect(pill?.width).toBeGreaterThanOrEqual(44);
        expect(pill?.height).toBeGreaterThanOrEqual(44);
      });
      await screen("row-page", async () => {
        await page.goto(`${ws}/p/${rowId}`);
        await expect(page.locator(".editable.type-select")).toBeVisible();
        const more = page.getByRole("button", { name: /more propert/ });
        if (await more.count()) await more.tap();
      });
      for (const type of ["select", "status", "date", "text", "number", "url"]) {
        await screen(`editor-${type}`, async () => {
          await sheetClosed();
          await page.locator(`.editable.type-${type}`).first().tap();
          await expect(page.locator(".sheet, [role=dialog], .editable input, .editable textarea").first()).toBeVisible();
        });
      }
      await screen("property-menu", async () => {
        await page.goto(`${ws}/p/${rowId}`);
        await page.getByText("Stage", { exact: true }).first().tap();
        await expect(page.locator(".sheet").first()).toBeVisible();
      });
      await screen("peek", async () => {
        await page.goto(`${database}?peek=${rowId}`);
        await expect(page.locator(".editable.type-select").first()).toBeVisible();
      });
      await screen("search", async () => {
        await page.goto(ws);
        await openDrawer(page);
        await page.locator(".sidebar").getByRole("button", { name: /^Search/ }).tap();
        await page.getByRole("combobox", { name: "Search" }).fill("Tap");
        await expect(page.getByRole("option").first()).toBeVisible();
      });
      await screen("inbox", async () => {
        await page.goto(ws);
        await openDrawer(page);
        await page.locator(".sidebar").getByRole("button", { name: /^Inbox/ }).tap();
        await expect(page.getByRole("dialog", { name: "Inbox" })).toBeVisible();
      });
      await screen("trash", async () => {
        await page.goto(database);
        await button("Page actions").tap();
        await page.getByRole("menuitem", { name: /Move to Trash/i }).tap();
        await page.goto(`${ws}/trash`);
        await expect(page.getByRole("searchbox", { name: "Search trash" })).toBeVisible();
      });
      await screen("settings", async () => {
        await page.goto(`${ws}/settings`);
        await expect(page.locator(".settings__row").first()).toBeVisible();
      });
      for (const tab of SETTINGS) {
        await screen(`settings-${tab}`, async () => {
          await page.goto(`${ws}/settings/${tab}`);
          await expect(page.locator(".settings__content > *").first()).toBeVisible();
        });
      }

      console.log(`Exempt links in running text:\n${[...exempt].join("\n") || "none"}`);
      expect(failures, failures.join("\n")).toEqual([]);
    });
  });
}
