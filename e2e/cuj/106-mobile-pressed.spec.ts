import { randomUUID } from "node:crypto";
import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, openDrawer, pixel7 } from "../helpers/mobile.ts";

async function seed(context: BrowserContext) {
  const user = await signIn(context, { email: uniqueEmail("cuj106"), name: "Press Tester" });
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
  const made = await post<{ collection: { id: string } }>("collections", {
    parent: { type: "team", teamId: tree.teams[0]?.id },
    inline: false,
    title: "Press base",
  });
  await post(`collections/${made.collection.id}/rows`, { props: {} });
  return `/u/${user.accountIndex}/w/${user.slug}/p/${made.collection.id}`;
}

/** Holds a finger on the element until its background layer appears. The gesture then ends as a real tap. */
async function expectPressedTint(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  await expect(target).toHaveCSS("-webkit-tap-highlight-color", "rgba(0, 0, 0, 0)");
  await expect(target).toHaveCSS("background-image", "none");
  // A sheet or drawer may still be sliding in.
  await page.evaluate(async () => {
    await Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => null)));
  });
  const box = await target.boundingBox();
  if (box === null) throw new Error("target has no box");
  const cdp = await page.context().newCDPSession(page);
  // Near the left edge: clear of the row's own action buttons.
  const gesture = cdp.send("Input.synthesizeTapGesture", { x: box.x + 12, y: box.y + box.height / 2, duration: 400, gestureSourceType: "touch" });
  await expect(target).toHaveCSS("background-image", /linear-gradient/, { timeout: 2_000 });
  await gesture;
  await cdp.detach();
}

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-106 mobile pressed states, ${name}`, () => {
    test.use(device);

    test("a table cell, a menu item and sidebar rows tint while pressed, with no tap highlight", async ({ page, context }) => {
      const database = await seed(context);
      await page.goto(database);

      await expectPressedTint(page, page.locator(".t-row.t-body .t-cell").first());

      await page.goto(database);
      await page.getByRole("button", { name: "Page actions", exact: true }).filter({ visible: true }).first().tap();
      await expectPressedTint(page, page.getByRole("menuitem").first());
      // Each held press ends as a tap, so every target starts from a fresh load.
      await page.goto(database);

      await openDrawer(page);
      await expectPressedTint(page, page.locator(".sidebar .sb-row").first());

      // A favorite row is not a tree row, but it tints as a whole too, not only its link.
      await page.goto(database);
      await page.getByRole("button", { name: "Page actions", exact: true }).filter({ visible: true }).first().tap();
      // Leaving the page before the write lands would drop the favorite.
      const saved = page.waitForResponse((res) => res.request().method() === "PUT" && res.url().includes("/favorites/") && res.ok());
      await page.getByRole("menuitem", { name: "Add to Favorites" }).tap();
      await saved;
      await page.goto(database);
      await openDrawer(page);
      const favorite = page.locator(".sidebar [data-favorite-id]").first();
      await expectPressedTint(page, favorite);
    });
  });
}
