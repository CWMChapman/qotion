import { randomUUID } from "node:crypto";
import { type BrowserContext, type Page, expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

/** A full-page database with a "Kind" select ("Idea", "Done, shipped") and one row set to "Idea". */
async function seed(page: Page, context: BrowserContext): Promise<void> {
  const user = await signIn(context, { email: uniqueEmail("cuj120"), name: "Option Tester" });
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
  const made = await post<{ collection: { id: string } }>("collections", { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Options base" });
  const collection = made.collection.id;
  const idea = randomUUID();
  const options = [
    { id: idea, name: "Idea", color: "blue" },
    { id: randomUUID(), name: "Done, shipped", color: "green" },
  ];
  const added = await post<{ property: { def: { id: string } } }>(`collections/${collection}/properties`, { name: "Kind", type: "select", config: { options } });
  await post(`collections/${collection}/rows`, { props: { [added.property.def.id]: idea } });
  // A property added over REST starts hidden: show it in the table.
  const got = await context.request.get(`${base}/collections/${collection}`, { headers: headers() });
  const view = ((await got.json()) as { views: Array<{ version: number; config: { id: string; visible: string[] } }> }).views[0];
  if (view === undefined) throw new Error("the database has no view");
  const shown = await context.request.put(`${base}/views/${view.config.id}`, {
    headers: { ...headers(), "If-Match": String(view.version) },
    data: { config: { ...view.config, visible: [...new Set([...view.config.visible, added.property.def.id])] } },
  });
  expect(shown.ok(), await shown.text()).toBe(true);
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${collection}`);
  await expect(page.locator(".t-row.t-body")).toHaveCount(1, { timeout: 20_000 });
}

const cell = (page: Page, text: string) => page.locator(".t-row.t-body .t-cell").filter({ hasText: text });
const search = (page: Page) => page.locator(".option-menu .option-search input");

test("CUJ-120 Enter with no matching option keeps the cell value", async ({ page, context }) => {
  await seed(page, context);
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PATCH") writes.push(r.url());
  });
  await cell(page, "Idea").click();
  await search(page).pressSequentially("x".repeat(150));
  await expect(search(page)).toHaveValue("x".repeat(100));
  await search(page).press("Enter");
  await expect(search(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(search(page)).toBeHidden();
  await page.reload();
  await expect(cell(page, "Idea")).toBeVisible();
  expect(writes).toEqual([]);
});

test("CUJ-120 the create row is reachable by keyboard on a partial match", async ({ page, context }) => {
  await seed(page, context);
  await cell(page, "Idea").click();
  await search(page).fill("Don");
  await search(page).press("ArrowDown");
  await search(page).press("ArrowDown");
  await expect(page.locator(".option-menu .menu-create")).toHaveClass(/active/);
  const stored = page.waitForResponse((r) => r.request().method() === "PATCH" && /\/rows\//.test(r.url()) && r.ok());
  await search(page).press("Enter");
  await stored;
  await page.reload();
  await expect(page.locator(".t-row.t-body .t-cell").getByText("Don", { exact: true })).toBeVisible();
});

test("CUJ-120 a composing Enter does not rename the view", async ({ page, context }) => {
  await seed(page, context);
  await page.getByRole("button", { name: "View actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit view", exact: true }).click();
  const name = page.getByRole("textbox", { name: "View name" });
  await name.fill("Half typed");
  await name.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(name).toBeVisible();
  await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();
});
