// Full width / Small text layout: the title re-fits, headings and the row peek follow Small text,
// and a database page has no switches.
import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const LONG = "Format test page with a fairly long title that wraps on a narrow column going on";

interface Session {
  context: BrowserContext;
  user: SignedIn;
}

function headers(user: SignedIn): Record<string, string> {
  return {
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  };
}

async function send<T>({ context, user }: Session, method: "post" | "patch", target: { path: string; data: object }): Promise<T> {
  const { path, data } = target;
  const res = await context.request[method](`/api/v1/workspaces/${user.workspaceId}/${path}`, { headers: headers(user), data });
  expect(res.ok(), await res.text()).toBe(true);
  return (await res.json()) as T;
}

/** Nothing of the title is hidden and no empty space is left under it. */
async function expectFitted(page: Page, selector: string): Promise<void> {
  await expect
    .poll(() => page.locator(selector).evaluate((el: HTMLTextAreaElement) => {
      const shown = el.getBoundingClientRect().height;
      el.style.height = "auto";
      const needed = el.scrollHeight;
      el.style.height = `${shown}px`;
      return Math.round(shown) - needed;
    }))
    .toBe(0);
}

const fontSizes = (page: Page, root: string) =>
  page.locator(`${root} .bn-block-content[data-content-type="heading"] .bn-inline-content, ${root} .bn-block-content[data-content-type="paragraph"] .bn-inline-content`)
    .evaluateAll((els) => els.slice(0, 4).map((el) => parseFloat(getComputedStyle(el).fontSize)));

/** Types H1, H2, H3 and a paragraph into the focused empty body. */
async function typeBlocks(page: Page): Promise<void> {
  for (const line of ["# One", "## Two", "### Three"]) {
    await page.keyboard.type(line);
    await page.keyboard.press("Enter");
  }
  await page.keyboard.type("body");
}

test.describe("CUJ-190 page layout follows its settings", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the title re-fits on every width and size change; headings shrink with Small text", async ({ page, context }) => {
    const user = await signIn(context, { email: uniqueEmail("cuj190"), name: "Layout Tester" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
    await page.getByRole("navigation", { name: "Sidebar" }).getByRole("button", { name: "New page", exact: true }).click();
    await expect(page).toHaveURL(/\/p\/[^/]+$/);
    const pageId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
    const activity = await context.request.get(`/api/v1/workspaces/${user.workspaceId}/pages/${pageId}/activity?limit=1`, { headers: headers(user) });
    expect(activity.status(), await activity.text()).toBe(200);

    await page.getByLabel("Page title").fill(LONG);
    await page.getByLabel("Page title").press("Enter");
    await expect(page.locator(".page-body .bn-editor")).toBeFocused();
    await typeBlocks(page);
    await expect.poll(() => fontSizes(page, ".page-body")).toEqual([30, 24, 20, 16]);
    await expectFitted(page, ".page-title");

    const toggle = async (name: string) => {
      await page.getByRole("button", { name: "Page actions" }).click();
      await page.getByRole("menuitem", { name: "Appearance" }).click();
      await page.getByRole("switch", { name }).click();
      await page.keyboard.press("Escape");
    };
    for (const name of ["Full width", "Small text", "Full width", "Small text"]) {
      await toggle(name);
      await expectFitted(page, ".page-title");
    }
    await toggle("Small text");
    await expect.poll(() => fontSizes(page, ".page-body")).toEqual([26.25, 21, 17.5, 14]);

    // A change made elsewhere, and a window resize.
    await send({ context, user }, "patch", { path: `pages/${pageId}`, data: { fullWidth: true, smallText: false } });
    await expect(page.locator(".page.mode-full")).toHaveClass(/page--full-width/);
    await expectFitted(page, ".page-title");
    await page.setViewportSize({ width: 800, height: 900 });
    await expectFitted(page, ".page-title");
  });

  test("a database page has no switches; a row's peek follows the row's Small text, live", async ({ page, context }) => {
    const user = await signIn(context, { email: uniqueEmail("cuj190-db"), name: "Layout Rows" });
    const tree = (await (await context.request.get(`/api/v1/workspaces/${user.workspaceId}/pages/tree`, { headers: headers(user) })).json()) as { teams: Array<{ id: string }> };
    const session = { context, user };
    const made = await send<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> }>(session, "post", {
      path: "collections",
      data: { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Layout base" },
    });
    const base = made.collection.id;
    const title = made.properties.find((p) => p.def.type === "title")?.def.id ?? "";
    const { row } = await send<{ row: { id: string } }>(session, "post", { path: `collections/${base}/rows`, data: { props: { [title]: [{ text: "Peeked" }] } } });
    const url = `/u/${user.accountIndex}/w/${user.slug}/p/${base}`;

    await page.goto(url);
    await page.getByRole("button", { name: "Page actions" }).click();
    await expect(page.getByRole("menuitem", { name: /^Copy link/ })).toBeVisible();
    await expect(page.getByRole("switch", { name: /Full width|Small text/ })).toHaveCount(0);

    await page.goto(`${url}?peek=${row.id}`);
    const peek = page.getByRole("complementary", { name: "Row peek" });
    await peek.locator('.bn-editor[contenteditable="true"]').click();
    await typeBlocks(page);
    await expect.poll(() => fontSizes(page, ".peek")).toEqual([30, 24, 20, 16]);

    await send({ context, user }, "patch", { path: `pages/${row.id}`, data: { smallText: true } });
    await expect.poll(() => fontSizes(page, ".peek")).toEqual([26.25, 21, 17.5, 14]);
    await expectFitted(page, ".peek-title");
    await page.reload();
    await expect.poll(() => fontSizes(page, ".peek")).toEqual([26.25, 21, 17.5, 14]);
  });
});
