import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { APIRequestContext } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

function baseOrigin(): string {
  return new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
}

function authHeaders(user: SignedIn, mutate = false): Record<string, string> {
  return {
    Origin: baseOrigin(),
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    ...(mutate ? { "X-TN-Mutation-Id": randomUUID() } : {}),
  };
}

async function seedDatabaseWithRow(request: APIRequestContext, user: SignedIn) {
  const treeRes = await request.get(`/api/v1/workspaces/${user.workspaceId}/pages/tree`, {
    headers: authHeaders(user),
  });
  expect(treeRes.ok()).toBe(true);
  const tree = (await treeRes.json()) as { teams: Array<{ id: string }> };
  const teamId = tree.teams[0]?.id;
  expect(teamId).toBeTruthy();

  const colRes = await request.post(`/api/v1/workspaces/${user.workspaceId}/collections`, {
    headers: authHeaders(user, true),
    data: { parent: { type: "team", teamId }, inline: false, title: "Event Planner" },
  });
  expect(colRes.ok()).toBe(true);
  const bundle = (await colRes.json()) as {
    collection: { id: string };
    properties: Array<{ def: { id: string; type: string } }>;
  };
  const collectionId = bundle.collection.id;
  const titlePropId = bundle.properties.find((p) => p.def.type === "title")?.def.id;
  expect(titlePropId).toBeTruthy();

  const optIdea = randomUUID();
  const optDone = randomUUID();
  const statusRes = await request.post(`/api/v1/workspaces/${user.workspaceId}/collections/${collectionId}/properties`, {
    headers: authHeaders(user, true),
    data: {
      name: "Status",
      type: "status",
      config: {
        options: [
          { id: optIdea, name: "Proposed", color: "purple" },
          { id: optDone, name: "Done", color: "green" },
        ],
        groups: [
          { id: "to_do", name: "To-do", optionIds: [optIdea] },
          { id: "in_progress", name: "In progress", optionIds: [] },
          { id: "complete", name: "Complete", optionIds: [optDone] },
        ],
      },
    },
  });
  expect(statusRes.ok()).toBe(true);

  const notesRes = await request.post(`/api/v1/workspaces/${user.workspaceId}/collections/${collectionId}/properties`, {
    headers: authHeaders(user, true),
    data: { name: "Notes", type: "text", config: {} },
  });
  expect(notesRes.ok()).toBe(true);

  const rowRes = await request.post(`/api/v1/workspaces/${user.workspaceId}/collections/${collectionId}/rows`, {
    headers: authHeaders(user, true),
    data: {
      props: {
        [titlePropId ?? ""]: [{ type: "text", text: "Launch post" }],
      },
    },
  });
  expect(rowRes.ok()).toBe(true);
  const createdRow = (await rowRes.json()) as { row: { id: string } };
  return { collectionId, rowId: createdRow.row.id };
}

test.describe("CUJ-16 row page", () => {
  test("opens a row by click, shows top-bar breadcrumb, type icons, Empty placeholder, and edits Status in place", async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1300, height: 900 });
    const user = await signIn(context, { email: uniqueEmail("rowpage"), name: "Row Tester" });
    const { collectionId, rowId } = await seedDatabaseWithRow(context.request, user);

    await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${collectionId}`);
    const row = page.locator(".t-row.t-body").filter({ hasText: "Launch post" }).first();
    await expect(row).toBeVisible();
    await row.hover();
    await row.locator(".open-btn").click();

    await expect(page.getByRole("complementary", { name: "Row peek" })).toBeVisible();
    await page.getByRole("button", { name: "Open in full page" }).click();
    await expect(page).toHaveURL(new RegExp(`/u/${user.accountIndex}/w/${user.slug}/p/${rowId}`));

    // Top-bar breadcrumb: Workspace / Database / Row title, and no duplicate in-content breadcrumb.
    const topCrumbs = page.locator(".topbar .crumbs");
    await expect(topCrumbs).toContainText("Event Planner");
    await expect(topCrumbs).toContainText("Launch post");
    await expect(page.locator(".page-crumbs")).toHaveCount(0);

    // One title, aligned with property labels.
    await expect(page.getByLabel("Page title")).toHaveCount(1);
    await expect(page.getByLabel("Page title")).toHaveValue("Launch post");

    // Property type icons and Empty placeholder.
    const propRows = page.locator(".row-header .row-prop");
    await expect(propRows).toHaveCount(2);
    await expect(propRows.nth(0).locator(".row-prop-name svg")).toHaveCount(1);
    await expect(propRows.nth(1).locator(".row-prop-name svg")).toHaveCount(1);
    await expect(propRows.filter({ hasText: "Notes" }).locator(".placeholder")).toHaveText("Empty");

    // Edit Status in place and verify reload persists.
    const statusRow = propRows.filter({ hasText: "Status" });
    await statusRow.locator(".editable").click();
    const patchPromise = page.waitForResponse(
      (res) => res.request().method() === "PATCH" && res.url().includes(`/rows/${rowId}`) && res.ok(),
    );
    await page.getByRole("button", { name: "Done" }).click();
    await patchPromise;
    await expect(statusRow).toContainText("Done");

    await page.reload();
    await expect(page.locator(".row-header .row-prop").filter({ hasText: "Status" })).toContainText("Done");
  });
});
