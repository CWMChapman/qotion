import { expect, test } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

function baseOrigin(): string {
  return new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
}

function authHeaders(who: SignedIn): Record<string, string> {
  return { "X-TN-Account": String(who.accountIndex), "X-TN-User": who.userId };
}

async function importFixture(page: import("@playwright/test").Page, who: SignedIn): Promise<{ collectionPageId: string }> {
  const res = await page.request.post("/api/test/import", {
    headers: { Origin: baseOrigin(), ...authHeaders(who) },
    data: { workspaceSlug: who.slug },
  });
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { collectionPageId: string | null };
  if (body.collectionPageId === null) throw new Error("Expected collectionPageId from /api/test/import");
  return { collectionPageId: body.collectionPageId };
}

test.describe("CUJ-17 full-page database shell", () => {
  test("opens by click with one title, Default view first, wide table, and calendar/board views", async ({ page, context }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const who = await signIn(context, { email: uniqueEmail("dbpage"), name: "Db Page Owner" });
    await importFixture(page, who);

    await page.goto(`/u/${who.accountIndex}/w/${who.slug}`);
    const sidebarLink = page.locator("aside, .sidebar").first().getByText("Event Planner");
    await expect(sidebarLink).toBeVisible({ timeout: 15_000 });
    await sidebarLink.click();

    await expect(page.locator(".database")).toBeVisible({ timeout: 15_000 });

    // One title element, no doubled page-header title or in-content breadcrumb.
    await expect(page.locator(".db-title")).toHaveCount(1);
    await expect(page.locator(".db-title")).toHaveValue("Event Planner");
    await expect(page.locator(".page-title")).toHaveCount(0);
    await expect(page.locator(".page-crumbs")).toHaveCount(0);

    // View tabs follow stored position order with Default view first and selected.
    const tabs = page.locator(".view-tabs [role='tab']");
    await expect(tabs.first()).toHaveText("Default view");
    await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
    await expect(tabs.nth(1)).toHaveText("Calendar");
    await expect(tabs.nth(2)).toHaveText("Pipeline");

    // Table uses the wide layout (wider than the 720px text column).
    const tableBox = await page.locator(".database .table-scroll").boundingBox();
    expect(tableBox).not.toBeNull();
    expect(tableBox!.width).toBeGreaterThan(720);

    // Switching to Calendar and Board views renders them.
    await tabs.nth(1).click();
    await expect(page.locator(".database .calendar")).toBeVisible();

    await tabs.nth(2).click();
    await expect(page.locator(".database .board")).toBeVisible();
  });
});
