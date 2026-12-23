import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const ROWS = 8;

async function seed(request: APIRequestContext, user: SignedIn) {
  const headers = () => ({
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  });
  const base = `/api/v1/workspaces/${user.workspaceId}`;
  const tree = (await (await request.get(`${base}/pages/tree`, { headers: headers() })).json()) as { teams: Array<{ id: string }> };
  const created = await request.post(`${base}/collections`, {
    headers: headers(),
    data: { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Assets" },
  });
  const bundle = (await created.json()) as { collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> };
  const collectionId = bundle.collection.id;
  for (const [name, type] of [["Summary", "text"], ["Flyer Link", "url"], ["Invites", "number"]] as const) {
    const res = await request.post(`${base}/collections/${collectionId}/properties`, { headers: headers(), data: { name, type, config: {} } });
    expect(res.ok()).toBe(true);
  }
  const titleId = bundle.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  // Enough rows that the last one sits below any toolbar menu.
  for (let i = 1; i <= ROWS; i++) {
    const row = await request.post(`${base}/collections/${collectionId}/rows`, {
      headers: headers(),
      data: { props: { [titleId]: [{ type: "text", text: `Launch post ${i}` }] } },
    });
    expect(row.ok()).toBe(true);
  }
  return { collectionId };
}

async function openDatabase(page: Page, user: SignedIn, collectionId: string) {
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${collectionId}`);
  await expect(page.locator(".t-row.t-body")).toHaveCount(ROWS);
}

async function openPeek(page: Page) {
  const row = page.locator(".t-row.t-body").first();
  // The title cell: the row's middle can lie under a peek that a reload left open.
  await row.locator(".t-cell").first().hover();
  await row.locator(".open-btn").click();
  const peek = page.getByRole("complementary", { name: "Row peek" });
  await expect(peek).toBeVisible();
  return peek;
}

const saved = (page: Page) => page.waitForResponse((res) => res.request().method() === "PATCH" && res.url().includes("/rows/") && res.ok());

test.describe("CUJ-27 menus, popovers and the inline value editor", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("keeps a scheme-less URL, rejects a non-number visibly, commits on Escape and covers the value", async ({ page, context }) => {
    const user = await signIn(context, { email: uniqueEmail("cuj27"), name: "Menu Tester" });
    const { collectionId } = await seed(context.request, user);
    await openDatabase(page, user, collectionId);
    const peek = await openPeek(page);
    const value = (name: string) => peek.locator(".row-prop").filter({ hasText: name }).locator(".editable");
    const editor = page.locator(".text-editor textarea");

    await value("Flyer Link").click();
    await editor.fill("example.com/a");
    const urlSaved = saved(page);
    await editor.press("Enter");
    await urlSaved;
    await expect(value("Flyer Link")).toHaveText("example.com/a");

    await value("Invites").click();
    await editor.fill("abc");
    await editor.press("Enter");
    await expect(page.locator(".text-editor").getByRole("alert")).toHaveText("Not a number");
    await editor.press("Escape");
    await expect(editor).toHaveCount(0);

    const valueBox = await value("Summary").boundingBox();
    await value("Summary").click();
    const editorBox = await page.locator(".text-editor").boundingBox();
    expect(Math.abs((editorBox?.y ?? 0) - (valueBox?.y ?? -100))).toBeLessThanOrEqual(2);
    await editor.pressSequentially("first");
    await editor.press("Enter");
    await expect(value("Summary")).toHaveText("first");

    await value("Summary").click();
    await editor.pressSequentially(" EDITED");
    const briefSaved = saved(page);
    await editor.press("Escape");
    await briefSaved;
    await expect(value("Summary")).toHaveText("first EDITED");

    await page.reload();
    await openPeek(page);
    await expect(value("Flyer Link")).toHaveText("example.com/a");
    await expect(value("Summary")).toHaveText("first EDITED");
  });

  test("drives a menu by keyboard and dismisses a popover without clicking through", async ({ page, context }) => {
    const user = await signIn(context, { email: uniqueEmail("cuj27k"), name: "Keyboard Tester" });
    const { collectionId } = await seed(context.request, user);

    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
    await page.getByRole("button", { name: "New page in General" }).click();
    await expect(page).toHaveURL(/\/p\/.+/);
    const actions = page.getByRole("button", { name: "Page actions" });
    await expect(actions).toBeEnabled();
    await actions.focus();
    await page.keyboard.press("Enter");
    const items = page.getByRole("menuitem");
    await expect(items.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Link copied")).toBeVisible();
    await expect(actions).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(items.first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(actions).toBeFocused();

    await openDatabase(page, user, collectionId);
    await page.getByRole("button", { name: "Add view" }).click();
    await expect(page.getByRole("menu")).toBeVisible();
    // A click-through on the row's "Open" button would show the peek.
    const last = page.locator(".t-row.t-body").last();
    await last.hover();
    await last.locator(".open-btn").click();
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(page.getByRole("complementary", { name: "Row peek" })).toHaveCount(0);
    await expect(page.locator(".text-editor")).toHaveCount(0);
  });
});
