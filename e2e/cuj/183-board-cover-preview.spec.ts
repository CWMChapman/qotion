// Board card preview "Page cover": the row's cover on its card, sized by card size, on desktop and phones.
import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

const TITLE = "Covered card";

interface Seeded {
  url: string;
  user: SignedIn;
  rowId: string;
}

function headers(user: SignedIn): Record<string, string> {
  return {
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  };
}

/** A database with one row in a status, and a board view with the given card preview. */
async function seed(context: BrowserContext, preview: "page_content" | "page_cover", cardSize?: "large"): Promise<Seeded> {
  const user = await signIn(context, { email: uniqueEmail("cuj183"), name: "Cover Board" });
  const base = `/api/v1/workspaces/${user.workspaceId}`;
  const post = async <T>(path: string, data: object): Promise<T> => {
    const res = await context.request.post(`${base}/${path}`, { headers: headers(user), data });
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()) as T;
  };
  const tree = (await (await context.request.get(`${base}/pages/tree`, { headers: headers(user) })).json()) as { teams: Array<{ id: string }> };
  const made = await post<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> }>("collections", {
    parent: { type: "team", teamId: tree.teams[0]?.id },
    inline: false,
    title: "Cover base",
  });
  const id = made.collection.id;
  const title = made.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  const stage = (await post<{ property: { def: { id: string; config: { options?: Array<{ id: string }> } } } }>(`collections/${id}/properties`, { name: "Stage", type: "status" })).property.def;
  const { row } = await post<{ row: { id: string } }>(`collections/${id}/rows`, {
    props: { [title]: [{ text: TITLE }], [stage.id]: stage.config.options?.[0]?.id },
  });
  await post(`collections/${id}/views`, {
    name: "Board",
    type: "board",
    config: { visible: [title], group: { propertyId: stage.id, hideEmpty: false, sort: "manual" }, cardPreview: { type: preview }, cardSize },
  });
  return { url: `/u/${user.accountIndex}/w/${user.slug}/p/${id}`, user, rowId: row.id };
}

const card = (page: Page) => page.locator(".b-col .b-card", { hasText: TITLE });
const cardCover = (page: Page) => card(page).locator(".b-preview--cover");
const height = async (page: Page) => Math.round((await cardCover(page).boundingBox())?.height ?? 0);

/** Opens view settings and picks a button there; waits for the view write. */
async function setting(page: Page, role: "radio" | "button", name: string): Promise<void> {
  await page.getByRole("button", { name: "More", exact: true }).click();
  const saved = page.waitForResponse((r) => r.request().method() === "PUT" && /\/views\//.test(r.url()) && r.ok());
  await page.getByRole(role, { name, exact: true }).click();
  await saved;
  await page.keyboard.press("Escape");
}

test.describe("CUJ-183 board page cover preview", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("a row's cover shows on its card once the view asks for it, follows card size, and drags", async ({ page, context }) => {
    const { url } = await seed(context, "page_content");
    await page.goto(url);
    await page.getByRole("tab", { name: "Board" }).click();

    // Add a cover on the row's page; a page content preview does not draw it.
    await card(page).click();
    await page.locator(".peek").getByRole("button", { name: "Open in full page" }).click();
    await expect(page.getByLabel("Page title")).toHaveValue(TITLE);
    await page.locator(".page-header").hover();
    const covered = page.waitForResponse((r) => r.request().method() === "PATCH" && r.ok());
    await page.getByRole("button", { name: "Add cover" }).click();
    await covered;
    await page.goto(url);
    await page.getByRole("tab", { name: "Board" }).click();
    await expect(card(page)).toBeVisible();
    await expect(cardCover(page)).toHaveCount(0);

    await setting(page, "radio", "Page cover");
    await expect(cardCover(page).locator(".cover-image")).toBeVisible();
    expect(await height(page)).toBe(150);
    await setting(page, "button", "Small");
    await expect.poll(() => height(page)).toBe(100);
    await setting(page, "button", "Large");
    await expect.poll(() => height(page)).toBe(200);

    await page.reload();
    await expect(cardCover(page).locator(".cover-image")).toBeVisible();
    expect(await height(page)).toBe(200);

    // The cover is part of the card's drag handle.
    const target = page.locator(".b-col").filter({ has: page.locator(".b-head", { hasText: "In progress" }) });
    await cardCover(page).dragTo(target);
    await expect(target.locator(".b-card", { hasText: TITLE })).toHaveCount(1);

    await setting(page, "radio", "None");
    await expect(cardCover(page)).toHaveCount(0);
  });
});

for (const [device, profile] of Object.entries({ "Pixel 7": pixel7, "iPhone 14": iphone14 })) {
  test.describe(`CUJ-183 board page cover preview on ${device}`, () => {
    test.use(profile);

    test("the cover fits the column and a long press on it lifts the card", async ({ page, context }) => {
      const { url, user, rowId } = await seed(context, "page_cover", "large"); // phones show Large as Medium
      const res = await context.request.patch(`/api/v1/workspaces/${user.workspaceId}/pages/${rowId}`, {
        headers: headers(user),
        data: { cover: { v: 1, kind: "gallery", id: "blue" } },
      });
      expect(res.ok(), await res.text()).toBe(true);
      await page.goto(url);
      await page.locator(".view-pill").tap();
      await page.locator(".sheet").getByText("Board", { exact: true }).tap();
      await expect(page.locator(".sheet:visible")).toHaveCount(0);

      await expect(cardCover(page).locator('[data-cover="blue"]')).toBeVisible();
      const outer = (await card(page).boundingBox())!;
      const box = (await cardCover(page).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(outer.x - 0.5);
      expect(box.x + box.width).toBeLessThanOrEqual(outer.x + outer.width + 0.5);
      expect(Math.round(box.height)).toBe(150);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

      const touch = { pointerType: "touch", clientX: box.x + 20, clientY: box.y + 20, bubbles: true };
      const image = cardCover(page).locator(".cover-image");
      await image.dispatchEvent("pointerdown", touch);
      await expect(page.locator(".b-ghost")).toBeVisible();
      await image.dispatchEvent("pointerup", touch);
      await expect(page.getByRole("menuitem", { name: "Move to group…" })).toBeVisible();
    });
  });
}
