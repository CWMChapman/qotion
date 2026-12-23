// MR4-2: a property added through the API shows as a table column, so its footer Calculate is reachable.
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";

test("properties added through the API appear as table columns", async ({ page, context, baseURL }) => {
  const user = await signIn(context, { email: `vo-cuj208-${Date.now()}@test.local`, name: "Api Columns" });
  const headers = () => ({ Origin: new URL(baseURL ?? "").origin, "X-TN-Account": String(user.accountIndex), "X-TN-User": user.userId, "X-TN-Mutation-Id": randomUUID() });
  const base = `/api/v1/workspaces/${user.workspaceId}`;
  const tree = (await (await context.request.get(`${base}/pages/tree`, { headers: headers() })).json()) as { teams: Array<{ id: string }> };
  const made = await context.request.post(`${base}/collections`, { headers: headers(), data: { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Api base" } });
  const { collection } = (await made.json()) as { collection: { id: string } };
  for (const [name, type] of [["Estimate", "number"], ["Stage", "status"]]) {
    const res = await context.request.post(`${base}/collections/${collection.id}/properties`, { headers: headers(), data: { name, type } });
    expect(res.ok(), await res.text()).toBe(true);
  }
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${collection.id}`);
  await expect(page.locator(".t-head .t-hcell")).toHaveText([/Name/, "Estimate", "Stage"]);
});
