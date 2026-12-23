// Preview round 2 gaps (28.4, MR2-2 to MR2-8): steady row page, cover fallback, phone toast, bar and targets.
import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, openDrawer } from "../helpers/mobile.ts";

test.setTimeout(120_000);

function headers(user: SignedIn): Record<string, string> {
  return {
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  };
}

/** A database with one row and a board view. */
async function seed(context: BrowserContext, name: string) {
  const user = await signIn(context, { email: uniqueEmail(name), name: "Gap Tester" });
  const base = `/api/v1/workspaces/${user.workspaceId}`;
  const post = async <T>(path: string, data: object): Promise<T> => {
    const res = await context.request.post(`${base}/${path}`, { headers: headers(user), data });
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()) as T;
  };
  const tree = (await (await context.request.get(`${base}/pages/tree`, { headers: headers(user) })).json()) as { teams: Array<{ id: string }> };
  const made = await post<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> }>("collections", {
    parent: { type: "team", teamId: tree.teams[0]?.id },
    inline: false,
    title: "Gap base",
  });
  const id = made.collection.id;
  const title = made.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  const stage = (await post<{ property: { def: { id: string; config: { options?: Array<{ id: string }> } } } }>(`collections/${id}/properties`, { name: "Stage", type: "status" })).property.def;
  const { row } = await post<{ row: { id: string } }>(`collections/${id}/rows`, { props: { [title]: [{ text: "Gap row" }], [stage.id]: stage.config.options?.[0]?.id } });
  await post(`collections/${id}/views`, { name: "Board", type: "board", config: { visible: [title], group: { propertyId: stage.id, hideEmpty: false, sort: "manual" } } });
  const app = `/u/${user.accountIndex}/w/${user.slug}`;
  return { user, base, app, databaseUrl: `${app}/p/${id}`, rowId: row.id };
}

test("a row page draws its body only with the properties, and a dead cover is gray", async ({ page, context }) => {
  const { user, base, app, rowId } = await seed(context, "cuj198a");
  const patched = await context.request.patch(`${base}/pages/${rowId}`, {
    headers: headers(user),
    data: { cover: { v: 1, kind: "link", url: "https://missing.invalid/cover.png" } },
  });
  expect(patched.ok(), await patched.text()).toBe(true);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/collections\/[^/]+\/rows(\/query)?(\?|$)/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`${app}/p/${rowId}`);
  await expect(page.getByLabel("Page title")).toHaveValue("Gap row");
  await expect(page.locator(".cover-image--missing")).toBeVisible();
  await expect(page.getByRole("status", { name: "Loading properties" })).toBeVisible();
  await expect(page.locator(".page-body")).toHaveCount(0);
  release();
  await expect(page.locator(".row-header")).toBeVisible();
  await expect(page.locator(".page-body .bn-editor")).toBeVisible({ timeout: 30_000 });
});

test("card preview order, and an untitled template's crumb", async ({ page, context }) => {
  const { databaseUrl } = await seed(context, "cuj198b");
  await page.goto(databaseUrl);
  await page.getByRole("tab", { name: "Board" }).click();
  await page.getByRole("button", { name: "More", exact: true }).click();
  const choices = page.getByRole("radiogroup", { name: "Card preview" }).getByRole("radio");
  await expect(choices).toHaveText([/^None/, /^Page cover/, /^Page content/, /^Files & media/]);
  await page.keyboard.press("Escape");
  await page.locator(".view-tools").getByRole("button", { name: "New page options" }).click();
  await page.getByRole("menuitem", { name: "New template" }).click();
  await expect(page.getByLabel("Page title")).toHaveAttribute("placeholder", "New page");
  await expect(page.locator(".crumb__label").last()).toHaveText("New page");
});

test.describe("on a phone", () => {
  test.use(iphone14);

  const body = (page: Page) => page.locator(".page-body .bn-editor").first();

  test("no bar button is cut in half, and a toast stays off an open sheet", async ({ page }) => {
    const user = await signIn(page.context(), { email: uniqueEmail("cuj198c"), name: "Gap Phone" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
    for (const title of ["Gap target", "Gap source"]) {
      const before = page.url();
      await openDrawer(page);
      await page.getByRole("button", { name: "New page", exact: true }).first().tap();
      await expect.poll(() => page.url()).not.toBe(before);
      await page.getByLabel("Page title").fill(title);
      await expect(body(page)).toHaveAttribute("contenteditable", "true", { timeout: 20_000 });
    }
    await body(page).locator(".bn-inline-content").first().tap();
    await page.keyboard.type("carry me", { delay: 20 });

    const bar = page.locator(".mobile-editor-bar");
    await expect(bar).toBeVisible();
    const clipped = () =>
      bar.evaluate((root) => {
        const edge = root.querySelector(".mobile-editor-bar__scroll")!.getBoundingClientRect().right;
        return [...root.querySelectorAll(".mobile-editor-bar__scroll button")]
          .map((b) => b.getBoundingClientRect())
          .filter((r) => r.left < edge - 1 && r.right > edge + 1).length;
      });
    await expect.poll(clipped).toBe(0);

    await bar.getByRole("button", { name: "Block actions" }).tap();
    await page.getByRole("menuitem", { name: "Move to" }).tap();
    await page.getByRole("dialog", { name: "Move to" }).getByRole("option", { name: "Gap target" }).tap();
    const toast = page.locator(".toast").filter({ hasText: "Moved to Gap target" });
    await expect(toast).toBeVisible();
    await page.getByRole("button", { name: "Page actions" }).tap();
    const sheet = page.locator(".sheet").last();
    await expect(sheet).toBeVisible();
    await expect
      .poll(async () => {
        const [t, s] = [await toast.boundingBox(), await sheet.boundingBox()];
        return (t?.y ?? 0) + (t?.height ?? 0) <= (s?.y ?? 0);
      })
      .toBe(true);
  });

  test("card size, card layout and the peek icon are 44px targets", async ({ page, context }) => {
    const { user, base, databaseUrl, rowId } = await seed(context, "cuj198d");
    const patched = await context.request.patch(`${base}/pages/${rowId}`, { headers: headers(user), data: { icon: "🎯" } });
    expect(patched.ok(), await patched.text()).toBe(true);
    await page.goto(databaseUrl);
    await page.locator(".view-pill").tap();
    await page.getByRole("dialog").getByRole("button", { name: "Board", exact: true }).tap();
    await page.locator(".b-card", { hasText: "Gap row" }).first().tap();
    const icon = page.locator(".peek .peek-icon");
    await expect(icon).toBeVisible();
    const box = await icon.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
    await page.goto(databaseUrl);

    await page.locator(".view-pill").tap();
    await page.getByRole("button", { name: "Actions for Board" }).tap();
    await page.getByRole("menuitem", { name: "Edit view" }).tap();
    for (const name of ["Small", "Medium", "Large", "Compact", "List"]) {
      const group = page.getByRole("group", { name: /Card/ });
      const target = group.getByRole("button", { name, exact: true });
      await target.scrollIntoViewIfNeeded();
      await expect.poll(async () => (await target.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  });
});
