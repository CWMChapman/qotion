// CUJ-77 Trash screen: database rows, errors, search without flicker, restore toast, whole-row link.
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

const rows = (page: Page) => page.locator(".trash-panel__row");
const row = (page: Page, title: string) => rows(page).filter({ hasText: title });
const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;

interface Session {
  page: Page;
  user: SignedIn;
}

async function post<T>({ page, user }: Session, path: string, data: object): Promise<T> {
  const res = await page.request.post(`/api/v1/workspaces/${user.workspaceId}${path}`, {
    headers: {
      Origin: origin,
      "X-TN-Account": String(user.accountIndex),
      "X-TN-User": user.userId,
      "X-TN-Mutation-Id": randomUUID(),
    },
    data,
  });
  expect(res.ok(), `${path} ${res.status()}`).toBe(true);
  return (await res.json()) as T;
}

async function setup(page: Page): Promise<{ user: SignedIn; teamId: string }> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj77"), name: "Trash Screen" });
  const res = await page.request.get(`/api/v1/workspaces/${user.workspaceId}/pages/tree`, {
    headers: { "X-TN-Account": String(user.accountIndex), "X-TN-User": user.userId },
  });
  const tree = (await res.json()) as { teams: Array<{ id: string }> };
  return { user, teamId: tree.teams[0]?.id ?? "" };
}

const trash = (page: Page, user: SignedIn, id: string) => post({ page, user }, `/pages/${id}/trash`, {});
const openTrash = (page: Page, user: SignedIn) => page.goto(`/u/${user.accountIndex}/w/${user.slug}/trash`);

test.describe("CUJ-77 trash screen", () => {
  test("names a row's database, and explains blocked and offline restores", async ({ page, context }) => {
    const { user, teamId } = await setup(page);
    const bundle = await post<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> }>(
      { page, user },
      "/collections",
      { parent: { type: "team", teamId }, inline: false, title: "Event Planner" },
    );
    const titleProp = bundle.properties.find((p) => p.def.type === "title")?.def.id ?? "";
    const { collection } = bundle;
    const created = await post<{ row: { id: string } }>({ page, user }, `/collections/${collection.id}/rows`, {
      props: { [titleProp]: [{ type: "text", text: "Launch post" }] },
    });
    await trash(page, user, created.row.id);
    await openTrash(page, user);
    await expect(row(page, "Launch post")).toContainText("In Event Planner");

    await trash(page, user, collection.id);
    await expect(rows(page)).toHaveCount(2);
    const restore = page.getByRole("button", { name: "Restore Launch post" });
    await restore.click();
    const alert = page.locator(".trash-panel__error");
    await expect(alert).toHaveText("Restore “Event Planner” first");
    await expect(page.locator(".trash-panel")).not.toContainText(/PAGE_TRASHED|Page trashed|Collection page/);

    // The row came back after the failure, so its buttons ignore clicks for SHIFT_LOCK_MS.
    await page.waitForTimeout(500);
    await context.setOffline(true);
    await restore.click();
    await expect(alert).toHaveText("You're offline — this needs a connection");
    await expect(page.locator(".trash-panel")).not.toContainText("OFFLINE_UNSUPPORTED");
    await context.setOffline(false);
  });

  test("keeps the list while searching, restores with a toast, and opens a page from its row", async ({ page }) => {
    const { user, teamId } = await setup(page);
    for (const title of ["Filler 0", "Filler 1", "Filler 2"]) {
      const made = await post<{ page: { id: string } }>({ page, user }, "/pages", { teamId, parentPageId: null, afterId: null, title });
      await trash(page, user, made.page.id);
    }
    await openTrash(page, user);
    await expect(rows(page)).toHaveCount(3);

    await page.evaluate(() => {
      new MutationObserver(() => {
        if (document.body.textContent?.includes("Loading trash")) document.body.dataset["flashed"] = "yes";
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    const search = page.getByRole("searchbox", { name: "Search trash" });
    await search.pressSequentially("Filler", { delay: 120 });
    await expect(page.getByRole("status", { name: "Searching trash" })).toHaveCount(0);
    await expect(rows(page)).toHaveCount(3);
    await expect(page.locator("body")).not.toHaveAttribute("data-flashed", "yes");
    await search.fill("");
    await expect(page.getByRole("status", { name: "Searching trash" })).toHaveCount(0);

    const second = rows(page).nth(1);
    const secondTitle = await second.locator(".trash-panel__title").innerText();
    const before = await second.boundingBox();
    const firstTitle = await rows(page).first().locator(".trash-panel__title").innerText();
    await rows(page).first().getByRole("button", { name: /^Restore/ }).click();
    await expect(rows(page)).toHaveCount(2);
    const toast = page.getByRole("status").filter({ hasText: `Restored “${firstTitle}”` });
    await expect(toast.getByRole("button", { name: "Open" })).toBeVisible();
    const after = await row(page, secondTitle).boundingBox();
    expect(after!.y).toBeCloseTo(before!.y - before!.height, 0);

    const target = rows(page).first();
    await expect(target.locator(".trash-panel__name svg")).toHaveCount(1);
    const box = (await target.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page).toHaveURL(/\/p\/[^/]+$/);
    await expect(page.getByRole("region", { name: "Trashed page notice" })).toBeVisible();
  });
});
