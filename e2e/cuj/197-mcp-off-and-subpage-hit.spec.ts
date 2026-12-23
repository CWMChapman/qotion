// Two phone-preview gaps (28.1, 23.3, 34.2): a server without MCP (plain http off loopback) leaves Settings >
// Connections and API tokens explaining HTTPS instead of failing, and a sub-page link row is a 44px target.
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14 } from "../helpers/mobile.ts";

test("without MCP, both integration tabs explain HTTPS and call no MCP route", async ({ page, context }) => {
  const user = await signIn(context, { email: uniqueEmail("cuj197"), name: "No Mcp" });
  await context.route("**/api/v1/meta", async (route) => {
    const response = await route.fetch();
    const meta = (await response.json()) as { capabilities: Record<string, boolean> };
    await route.fulfill({ response, json: { ...meta, capabilities: { ...meta.capabilities, mcp: false } } });
  });
  const mcpCalls: string[] = [];
  page.on("request", (request) => {
    if (/^\/api\/v1\/.*(api-tokens|mcp-grants)/.test(new URL(request.url()).pathname)) {
      mcpCalls.push(request.url());
    }
  });
  const settings = `/u/${user.accountIndex}/w/${user.slug}/settings`;

  await page.goto(`${settings}/api-tokens`);
  await expect(page.getByText(/API tokens need a secure address/)).toBeVisible();
  await expect(page.getByRole("button", { name: "New token" })).toHaveCount(0);

  await page.getByRole("link", { name: "Connections" }).click();
  await expect(page.getByText(/Connections need a secure address/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
  expect(mcpCalls).toEqual([]);
});

test.describe("phone", () => {
  test.use(iphone14);

  test("a sub-page link row has a 44px hit area", async ({ page, context }) => {
    const user = await signIn(context, { email: uniqueEmail("cuj197m"), name: "Sub Page" });
    const origin = new URL(test.info().project.use.baseURL ?? "").origin;
    const headers = {
      Origin: origin,
      "X-TN-Account": String(user.accountIndex),
      "X-TN-User": user.userId,
      "X-TN-Mutation-Id": randomUUID(),
    };
    const base = `/api/v1/workspaces/${user.workspaceId}`;
    const tree = (await (await context.request.get(`${base}/pages/tree`, { headers })).json()) as { teams: Array<{ id: string }> };
    const created = await context.request.post(`${base}/pages`, { headers, data: { teamId: tree.teams[0]?.id, parentPageId: null, afterId: null, title: "Parent" } });
    expect(created.ok(), await created.text()).toBe(true);
    const { page: parent } = (await created.json()) as { page: { id: string } };

    await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${parent.id}`);
    const editor = page.locator(".page-body .bn-editor");
    await editor.click();
    await page.keyboard.type("/page");
    await page.getByRole("option", { name: /^Page\b/ }).first().tap();
    await page.waitForURL((url) => !url.pathname.endsWith(parent.id));
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${parent.id}`);

    const row = page.locator(".page-body button.page-mention");
    await expect(row).toBeVisible();
    expect((await row.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    // The whole 44px answers a tap, not only the box.
    const covered = await row.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [r.top + 1, r.bottom - 1].every((y) => el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
    });
    expect(covered).toBe(true);
  });
});
