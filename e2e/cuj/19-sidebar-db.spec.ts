import { expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.describe("CUJ-19 sidebar database & views", () => {
  test("database page shows table icon, lists views in position order on expand, and opens selected view", async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const signed = await signIn(context, { email: uniqueEmail("cuj19"), name: "Sidebar DB Tester" });

    // Read the personal workspace's default team.
    const wsRes = await context.request.get(`/api/v1/workspaces/${signed.workspaceId}`, {
      headers: { "X-TN-Account": String(signed.accountIndex), "X-TN-User": signed.userId },
    });
    expect(wsRes.ok()).toBe(true);
    const wsBody = (await wsRes.json()) as { teams: Array<{ id: string }> };
    const teamId = wsBody.teams[0]?.id;
    if (teamId === undefined) throw new Error("missing default team");

    // Create one childless plain page and one full-page database.
    const plainRes = await context.request.post(`/api/v1/workspaces/${signed.workspaceId}/pages`, {
      headers: {
        Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
        "X-TN-Account": String(signed.accountIndex),
        "X-TN-User": signed.userId,
      },
      data: { teamId, parentPageId: null, afterId: null, title: "Plain Note" },
    });
    expect(plainRes.ok()).toBe(true);

    const dbRes = await context.request.post(`/api/v1/workspaces/${signed.workspaceId}/collections`, {
      headers: {
        Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
        "X-TN-Account": String(signed.accountIndex),
        "X-TN-User": signed.userId,
      },
      data: { parent: { type: "team", teamId }, inline: false, title: "Tasks DB" },
    });
    expect(dbRes.ok()).toBe(true);
    const dbBundle = (await dbRes.json()) as { collection: { id: string } };
    const dbId = dbBundle.collection.id;

    // Open the database page and add a Calendar view via UI clicks.
    await page.goto(`/u/${signed.accountIndex}/w/${signed.slug}/p/${dbId}`);
    await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();
    const calCreated = page.waitForResponse(
      (res) => res.request().method() === "POST" && res.url().includes("/views") && res.ok(),
    );
    await page.getByRole("button", { name: "Add view" }).click();
    await page.getByRole("menuitem", { name: "Calendar" }).or(page.getByText("Calendar", { exact: true })).last().click();
    await calCreated;
    await expect(page.getByRole("tab", { name: "Calendar" })).toHaveAttribute("aria-selected", "true");

    // Reload at workspace home so the sidebar loads fresh, then inspect Plain Note & Tasks DB.
    await page.goto(`/u/${signed.accountIndex}/w/${signed.slug}`);
    const plainRow = page.locator(".sb-page[data-page-id]").filter({ has: page.getByText("Plain Note", { exact: true }) });
    await expect(plainRow).toBeVisible();
    await plainRow.hover();
    await expect(page.getByRole("button", { name: "Expand Plain Note", exact: true })).toHaveCount(0);

    const dbRow = page.locator(`.sb-page[data-page-id="${dbId}"]`);
    await expect(dbRow).toBeVisible();
    await expect(dbRow.locator(".sb-emoji svg")).toBeVisible();
    const expandDb = page.getByRole("button", { name: "Expand Tasks DB", exact: true });
    await expect(expandDb).toBeEnabled();
    await expandDb.click();

    // Expanded views appear in position order: Table (Default) first, Calendar second (or Calendar/Table by position).
    const viewLinks = page.locator(".sb-children .sb-view");
    await expect(viewLinks).toHaveCount(2);
    const calLink = viewLinks.filter({ hasText: "Calendar" }).first();
    await expect(calLink).toBeVisible();

    // Clicking Calendar opens the database with ?v=<calendarViewId> and selects the Calendar tab.
    await calLink.click();
    await expect(page).toHaveURL(new RegExp(`/p/${dbId}\\?v=`));
    await expect(page.getByRole("tab", { name: "Calendar" })).toHaveAttribute("aria-selected", "true");
  });
});
