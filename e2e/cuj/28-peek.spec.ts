import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

async function seedDatabase(context: BrowserContext, user: SignedIn): Promise<string> {
  const headers = {
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
  };
  const tree = (await (await context.request.get(`/api/v1/workspaces/${user.workspaceId}/pages/tree`, { headers })).json()) as {
    teams: Array<{ id: string }>;
  };
  const res = await context.request.post(`/api/v1/workspaces/${user.workspaceId}/collections`, {
    headers: { ...headers, "X-TN-Mutation-Id": randomUUID() },
    data: { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Peek base" },
  });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { collection: { id: string } }).collection.id;
}

async function openRow(page: Page, title: string): Promise<void> {
  const row = page.locator(".t-row.t-body").filter({ hasText: title });
  await row.hover();
  await row.locator(".open-btn").click();
  await expect(page.getByRole("complementary", { name: "Row peek" })).toBeVisible();
}

test.describe("row side peek", () => {
  test("names a new row, edits its body, closes on Escape and outside click, and explains an unknown row", async ({ page, context }) => {
    await page.setViewportSize({ width: 1300, height: 850 });
    const user = await signIn(context, { email: uniqueEmail("peek"), name: "Peek Tester" });
    const collectionId = await seedDatabase(context, user);
    const url = `/u/${user.accountIndex}/w/${user.slug}/p/${collectionId}`;
    await page.goto(url);
    const peek = page.getByRole("complementary", { name: "Row peek" });

    await page.getByRole("button", { name: "New", exact: true }).click();
    const title = peek.getByLabel("Row title");
    await expect(title).toBeFocused();
    await page.keyboard.type("Peek named");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(peek).toHaveCount(0);
    await expect(page.locator(".t-row.t-body").filter({ hasText: "Peek named" })).toHaveCount(1);

    await openRow(page, "Peek named");
    await expect(peek.getByRole("region", { name: "Discussions" }).getByRole("textbox", { name: "Add a comment" })).toBeVisible();
    const body = peek.locator('.bn-editor[contenteditable="true"]');
    await expect(body).toBeVisible({ timeout: 15_000 });
    await body.click();
    await page.keyboard.type("Body text more");
    await expect(peek).toContainText("Body text more");
    await peek.getByRole("button", { name: "Open in full page" }).click();
    await expect(page.locator(".page-body .bn-editor")).toContainText("more", { timeout: 15_000 });

    await page.goto(url);
    await openRow(page, "Peek named");
    const rowId = new URL(page.url()).searchParams.get("peek") ?? "";
    await page.keyboard.press("Escape");
    await expect(peek).toHaveCount(0);
    await openRow(page, "Peek named");
    await page.getByLabel("Page title").or(page.locator(".db-title")).first().click({ position: { x: 12, y: 12 } }); // the peek covers the right half
    await expect(peek).toHaveCount(0);

    await page.goto(`${url}?peek=${randomUUID()}`);
    await expect(peek).toContainText("This page doesn't exist or was deleted");
    await peek.getByRole("button", { name: "Row actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Move to Trash" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await peek.getByRole("button", { name: "Close", exact: true }).click();
    await expect(peek).toHaveCount(0);

    await openRow(page, "Peek named");
    await peek.getByRole("button", { name: "Row actions" }).click();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    await expect(page.locator(".t-row.t-body").filter({ hasText: "Peek named" })).toHaveCount(0);
    await page.goto(`${url}?peek=${rowId}`);
    await expect(peek).toContainText("This page is in Trash");
    await peek.getByRole("button", { name: "Restore" }).click();
    await expect(peek.getByLabel("Row title")).toHaveValue("Peek named");
  });
});
