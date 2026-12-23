import { type BrowserContext, expect, test } from "@playwright/test";
import { type SignedIn, signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const headers = (user: SignedIn) => ({
  Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
  "X-TN-Account": String(user.accountIndex),
  "X-TN-User": user.userId,
});

/** A fresh full-page database in the signed-in user's first team. */
async function makeBase(context: BrowserContext, title: string) {
  const user = await signIn(context, { email: uniqueEmail("cuj202b"), name: "Gap Tester" });
  const api = `/api/v1/workspaces/${user.workspaceId}`;
  const send = async <T>(path: string, data: object): Promise<T> => {
    const res = await context.request.post(`${api}/${path}`, { headers: headers(user), data });
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()) as T;
  };
  const tree = (await (await context.request.get(`${api}/pages/tree`, { headers: headers(user) })).json()) as { teams: Array<{ id: string }> };
  const made = await send<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> }>("collections", {
    parent: { type: "team", teamId: tree.teams[0]?.id },
    inline: false,
    title,
  });
  const titleId = made.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  return { user, api, send, id: made.collection.id, titleId };
}

test.describe("CUJ-202 database: restore from Trash, group by number, contains filter", () => {
  test.use({ viewport: { width: 1300, height: 850 } });
  test.setTimeout(120_000);

  test("a trashed database comes back on Restore page; grouping and filtering work", async ({ page, context }) => {
    const user = await signIn(context, { email: uniqueEmail("cuj202"), name: "Gap Tester" });
    const api = `/api/v1/workspaces/${user.workspaceId}`;
    const send = async <T>(path: string, data: object): Promise<T> => {
      const res = await context.request.post(`${api}/${path}`, { headers: headers(user), data });
      expect(res.ok(), await res.text()).toBe(true);
      return (await res.json()) as T;
    };
    const tree = (await (await context.request.get(`${api}/pages/tree`, { headers: headers(user) })).json()) as { teams: Array<{ id: string }> };
    const made = await send<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> }>("collections", {
      parent: { type: "team", teamId: tree.teams[0]?.id },
      inline: false,
      title: "Gaps base",
    });
    const id = made.collection.id;
    const titleId = made.properties.find((p) => p.def.type === "title")?.def.id ?? "";
    const added = await send<{ property: { def: { id: string } } }>(`collections/${id}/properties`, { name: "Points", type: "number" });
    const pointsId = added.property.def.id;
    await send(`collections/${id}/rows`, { props: { [titleId]: [{ text: "Alpha row" }], [pointsId]: 7 } });

    await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${id}`);
    const row = page.locator(".t-row.t-body").filter({ hasText: "Alpha row" });
    await expect(row).toBeVisible({ timeout: 30_000 });

    // Loaded already in Trash (the fresh-load case).
    await send(`pages/${id}/trash`, {});
    await page.reload();
    await expect(page.getByText("Restore this page to see its contents")).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Restore page" }).click();
    await expect(row).toBeVisible({ timeout: 15_000 });

    // Trashed while open.
    await send(`pages/${id}/trash`, {});
    await expect(page.getByRole("button", { name: "Restore page" })).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Restore page" }).click();
    await expect(row).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await page.getByRole("menuitem", { name: "Name" }).click();
    await page.keyboard.type("Alph");
    await expect(row).toBeVisible();

    await page.reload();
    await expect(row).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: /^Group/ }).click();
    await page.getByRole("button", { name: "Group by property" }).click();
    await page.getByRole("menuitemradio", { name: "Points" }).or(page.getByRole("menuitem", { name: "Points" })).click();
    await expect(page.locator(".t-group-head").filter({ hasText: "7" })).toBeVisible();
    await expect(row).toBeVisible();
  });

  test("table rows reorder by dragging the handle", async ({ page, context }) => {
    const { user, send, id, titleId } = await makeBase(context, "Drag base");
    const added = await send<{ property: { def: { id: string } } }>(`collections/${id}/properties`, { name: "Num", type: "number" });
    for (let i = 0; i < 4; i++) await send(`collections/${id}/rows`, { props: { [titleId]: [{ text: `Row${i}` }], [added.property.def.id]: i } });

    await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${id}`);
    const names = page.locator(".t-row.t-body .t-title");
    await expect(names).toHaveCount(4, { timeout: 30_000 });

    // Drag the first row's handle below the third row.
    await names.first().hover();
    const third = page.locator(".t-row.t-body").nth(2);
    const box = await third.boundingBox();
    await page.locator(".t-row.t-body").first().getByRole("button", { name: "Row actions" }).dragTo(third, { targetPosition: { x: 100, y: (box?.height ?? 30) - 4 } });
    await expect(names).toHaveText([/Row1/, /Row2/, /Row0/, /Row3/]);
    await page.reload();
    await expect(names).toHaveText([/Row1/, /Row2/, /Row0/, /Row3/], { timeout: 15_000 });
  });

  test("a filter and sort on a deleted property are ignored", async ({ page, context }) => {
    const { user, send, id, titleId } = await makeBase(context, "Drag base");
    const added = await send<{ property: { def: { id: string } } }>(`collections/${id}/properties`, { name: "Num", type: "number" });
    for (let i = 0; i < 4; i++) await send(`collections/${id}/rows`, { props: { [titleId]: [{ text: `Row${i}` }], [added.property.def.id]: i } });

    // A view that shows Num, so the property can be deleted from its column header.
    const view = await send<{ view: { config: { id: string } } }>(`collections/${id}/views`, { name: "With Num", type: "table", config: { visible: [titleId, added.property.def.id] } });

    await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${id}?v=${view.view.config.id}`);
    const names = page.locator(".t-row.t-body .t-title");
    await expect(names).toHaveCount(4, { timeout: 30_000 });

    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await page.getByRole("menuitem", { name: "Num" }).click();
    await page.keyboard.type("2");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await expect(names).toHaveCount(1);
    await expect(page.getByRole("button", { name: "1 rule" })).toBeVisible();
    await page.getByRole("button", { name: "Sort", exact: true }).first().click();
    await page.getByRole("button", { name: "Add sort" }).or(page.getByRole("menuitem", { name: "Add sort" })).click();
    await page.getByRole("button", { name: "Sort property" }).click();
    await page.getByRole("menuitemradio", { name: "Num" }).or(page.getByRole("menuitem", { name: "Num" })).or(page.getByRole("option", { name: "Num" })).click();
    await page.keyboard.press("Escape");

    const sortChip = page.locator(".filter-bar .chip").filter({ hasText: "Num" });
    await expect(sortChip).toBeVisible();

    await page.locator(".t-head").getByText("Num", { exact: true }).click();
    await page.getByRole("menuitem", { name: "Delete property" }).click();
    const confirm = page.getByRole("dialog").getByRole("button", { name: "Delete" });
    if (await confirm.isVisible()) await confirm.click();
    await expect(names).toHaveCount(4);
    await expect(page.getByRole("button", { name: "1 rule" })).toHaveCount(0);
    await expect(sortChip).toHaveCount(0);

    // Undoing the delete brings the rule and the sort back.
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByRole("button", { name: "1 rule" })).toBeVisible();
    await expect(sortChip).toBeVisible();
    await expect(names).toHaveCount(1);
  });

  test("the board scrolls the page under a dragged card", async ({ page, context }) => {
    const { user, send, id, titleId } = await makeBase(context, "Drag base");
    // Board: enough cards in one column to overflow the window.
    const stage = await send<{ property: { def: { id: string } } }>(`collections/${id}/properties`, { name: "Stage", type: "select" });
    for (let i = 0; i < 30; i++) await send(`collections/${id}/rows`, { props: { [titleId]: [{ text: `Row${i}` }] } });
    const view = await send<{ view: { config: { id: string } } }>(`collections/${id}/views`, {
      name: "Board",
      type: "board",
      config: { visible: [titleId], group: { propertyId: stage.property.def.id, hideEmpty: false, sort: "manual" } },
    });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${id}?v=${view.view.config.id}`);
    const card = page.locator(".b-col [data-row-id]").first();
    await expect(card).toBeVisible({ timeout: 15_000 });
    const from = await card.boundingBox();
    const scrolled = () => page.evaluate(() => Math.max(...[...document.querySelectorAll("*")].map((el) => el.scrollTop)));
    expect(await scrolled()).toBe(0);
    await page.mouse.move((from?.x ?? 0) + 20, (from?.y ?? 0) + 10);
    await page.mouse.down();
    await page.mouse.move((from?.x ?? 0) + 30, (from?.y ?? 0) + 60, { steps: 5 });
    let step = 0;
    await expect
      .poll(async () => {
        await page.mouse.move((from?.x ?? 0) + 30 + (step++ % 2), 845);
        return scrolled();
      })
      .toBeGreaterThan(100);
    await page.keyboard.press("Escape");
    await page.mouse.up();
  });
});
