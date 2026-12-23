import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

test("CUJ-121 deleting an option removes it from rows and filters", async ({ page, context }) => {
  test.setTimeout(90_000);
  const user = await signIn(context, { email: uniqueEmail("cuj121"), name: "Option Deleter" });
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
  const made = await post<{ collection: { id: string } }>("collections", { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Delete base" });
  const collection = made.collection.id;
  const red = randomUUID();
  const options = [
    { id: red, name: "Red", color: "red" },
    { id: randomUUID(), name: "Blue", color: "blue" },
  ];
  const added = await post<{ property: { def: { id: string } } }>(`collections/${collection}/properties`, { name: "Tag", type: "select", config: { options } });
  await post(`collections/${collection}/rows`, { props: { [added.property.def.id]: red } });
  await post(`collections/${collection}/rows`, { props: {} });
  // The table view shows the new column.
  const bundle = (await (await context.request.get(`${base}/collections/${collection}`, { headers: headers() })).json()) as { views: Array<{ version: number; config: { id: string; visible: string[] } }> };
  const view = bundle.views[0];
  if (view !== undefined && !view.config.visible.includes(added.property.def.id)) {
    const config = { ...view.config, visible: [...view.config.visible, added.property.def.id] };
    const shown = await context.request.put(`${base}/views/${view.config.id}`, { headers: { ...headers(), "If-Match": String(view.version) }, data: { config } });
    expect(shown.ok(), await shown.text()).toBe(true);
  }
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${collection}`);
  const rows = page.locator(".t-row.t-body");
  await expect(rows).toHaveCount(2, { timeout: 20_000 });

  // Filter "Tag is Red".
  await page.locator(".view-tools").getByRole("button", { name: "Filter" }).click();
  const filterSearch = page.getByRole("textbox", { name: "Filter by…" });
  if (!(await filterSearch.isVisible())) await page.locator(".filter-bar").getByRole("button", { name: "Filter", exact: true }).click();
  await filterSearch.fill("Tag");
  await filterSearch.press("Enter");
  const value = page.locator(".rule-edit").getByRole("button", { name: "Option" });
  await value.click();
  // View edits are debounced: wait for this one to be stored, or the reload below can drop it.
  const filtered = page.waitForResponse((r) => r.request().method() === "PUT" && /\/views\//.test(r.url()) && (r.request().postData() ?? "").includes(red) && r.ok());
  await page.locator(".picker-menu").getByRole("menuitem", { name: "Red" }).click();
  await filtered;
  await expect(rows).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".rules-pop")).toBeHidden();

  // Delete Red from the first row's cell.
  await rows.locator(".t-cell").filter({ hasText: "Red" }).click();
  await page.locator(".option-row").filter({ hasText: "Red" }).getByRole("button", { name: "Option actions" }).click();
  const saved = page.waitForResponse((r) => r.request().method() === "PUT" && /\/properties\//.test(r.url()) && r.ok());
  await page.locator(".option-submenu").getByRole("menuitem", { name: "Delete" }).click();
  expect(((await (await saved).json()) as { convertedRows: number }).convertedRows).toBe(1);
  await page.keyboard.press("Escape");

  const expectCleared = async () => {
    await expect(rows).toHaveCount(2, { timeout: 20_000 });
    await expect(rows.getByText("Red", { exact: true })).toHaveCount(0);
    // The stale rule is not counted, so the chip reads "Filter".
    const chip = page.locator(".filter-bar").getByRole("button", { name: "Filter", exact: true });
    // The filter bar starts closed after a reload.
    if (!(await chip.isVisible())) await page.locator(".view-tools").getByRole("button", { name: "Filter" }).click();
    if (!(await value.isVisible())) await chip.click();
    await expect(value).toHaveText("Select…");
  };
  await expectCleared();
  await page.reload();
  await expectCleared();
  const stored = await context.request.get(`${base}/collections/${collection}/rows`, { headers: headers() });
  expect(stored.ok()).toBe(true);
  expect(await stored.text()).not.toContain(red);
});
