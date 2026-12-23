// Mobile polish: the peek bar names its row, a calm splash colour, database icons in Trash,
// and page controls that are always there on a phone.
import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

test.describe.configure({ timeout: 90_000 });

async function seed(page: Page) {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj209"), name: "Phone Tester" });
  const headers = () => ({
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  });
  const api = `/api/v1/workspaces/${user.workspaceId}`;
  const post = async <T>(path: string, data: object): Promise<T> => {
    const res = await page.context().request.post(`${api}/${path}`, { headers: headers(), data });
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()) as T;
  };
  const tree = (await (await page.context().request.get(`${api}/pages/tree`, { headers: headers() })).json()) as { teams: Array<{ id: string }> };
  const teamId = tree.teams[0]?.id ?? "";
  const made = await post<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> }>("collections", {
    parent: { type: "team", teamId },
    inline: false,
    title: "Phone database",
  });
  const database = made.collection.id;
  const title = made.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  const { row } = await post<{ row: { id: string } }>(`collections/${database}/rows`, { props: { [title]: [{ text: "Named row" }] } });
  const plain = await post<{ page: { id: string } }>("pages", { teamId, parentPageId: null, afterId: null, title: "Plain page" });
  const base = `/u/${user.accountIndex}/w/${user.slug}`;
  const trash = (id: string) => post(`pages/${id}/trash`, {});
  return { base, database, row: row.id, plain: plain.page.id, trash };
}

/** Shown without hovering, and big enough to tap. */
async function reachable(scope: Locator, names: readonly string[]): Promise<void> {
  for (const name of names) {
    const button = scope.getByRole("button", { name });
    await button.scrollIntoViewIfNeeded();
    await expect(button).toBeInViewport();
    await expect(button.locator("xpath=..")).toHaveCSS("opacity", "1");
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await button.click({ trial: true });
  }
}

for (const [device, profile] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-209 phone fixes, ${device}`, () => {
    test.use(profile);

    test("the peek bar names the row at once, and the add row is there", async ({ page }) => {
      const { base, database, row } = await seed(page);
      await page.goto(`${base}/p/${database}?peek=${row}`);
      const peek = page.locator("aside.peek");
      await expect(peek.getByLabel("Row title")).toHaveValue("Named row", { timeout: 20_000 });
      const name = peek.locator(".peek-bar__title");
      await expect(name).toHaveText("Named row");
      await expect(name).toBeInViewport();
      await expect(name).toHaveCSS("opacity", "1");
      await reachable(peek, ["Add icon", "Add cover", "Add comment"]);
    });

    test("M10b: a page's add row is there without hovering", async ({ page }) => {
      const { base, plain } = await seed(page);
      await page.goto(`${base}/p/${plain}`);
      await expect(page.locator(".page-title")).toHaveValue("Plain page", { timeout: 20_000 });
      await reachable(page.locator(".page-header"), ["Add icon", "Add cover", "Add comment"]);
    });

    test("M10a: Trash shows a database icon for a database only", async ({ page }) => {
      const { base, database, plain, trash } = await seed(page);
      await trash(database);
      await trash(plain);
      await page.goto(`${base}/trash`);
      const icon = (title: string) => page.locator(".trash-panel__row").filter({ hasText: title }).locator(".trash-panel__name svg");
      await expect(icon("Phone database")).toBeVisible({ timeout: 20_000 });
      const markup = (title: string) => icon(title).innerHTML();
      expect(await markup("Phone database")).not.toBe(await markup("Plain page"));
    });

    test("the installed app's splash colour is the dark background", async ({ page }) => {
      const manifest = (await (await page.request.get("/manifest.webmanifest")).json()) as Record<string, string>;
      expect(manifest["background_color"]).toBe("#191919");
      expect(manifest["theme_color"]).toBe("#191919");
    });

    for (const [scheme, color] of [["dark", "#191919"], ["light", "#ffffff"]] as const) {
      test(`the boot script sets the ${scheme} status bar colour before the app loads`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        // No external script may load (the dev entry or a built chunk): only the inline boot script runs.
        await page.route("**/*", (route) => (route.request().resourceType() === "script" ? route.abort() : route.fallback()));
        await page.goto("/");
        await expect(page.locator("#root")).toBeEmpty();
        await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", color);
      });
    }
  });
}

// A phone that reports hover (a stylus) still shows the row: the rule is the width, not the pointer.
test("M10b: a narrow screen shows the add row without hovering", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { base, plain } = await seed(page);
  await page.goto(`${base}/p/${plain}`);
  await expect(page.locator(".page-title")).toHaveValue("Plain page", { timeout: 20_000 });
  await page.mouse.move(0, 0);
  await page.locator(".page-title").evaluate((el: HTMLElement) => el.blur());
  await expect(page.locator(".page-header__controls")).toHaveCSS("opacity", "1");
  await reachable(page.locator(".page-header"), ["Add icon", "Add cover", "Add comment"]);
});
