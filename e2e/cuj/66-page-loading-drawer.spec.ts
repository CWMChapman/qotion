import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

function pageIdOf(page: Page): string {
  return new URL(page.url()).pathname.split("/").at(-1) ?? "";
}

async function newPage(page: Page, title: string): Promise<string> {
  const before = page.url();
  await page.getByRole("button", { name: "New page", exact: true }).first().click();
  await expect(page).not.toHaveURL(before);
  await expect(page.getByLabel("Page title")).toBeFocused();
  await expect(page.getByLabel("Page title")).toHaveValue("");
  const id = pageIdOf(page);
  const saved = page.waitForResponse(
    (res) => res.request().method() === "PATCH" && res.url().includes(`/pages/${id}`) && res.ok(),
  );
  await page.getByLabel("Page title").fill(title);
  await saved;
  return id;
}

/** Holds `GET /pages/:id` until the returned function is called. */
async function holdPage(page: Page, id: string): Promise<() => void> {
  let release = (): void => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(new RegExp(`/api/v1/workspaces/[^/]+/pages/${id}(\\?.*)?$`), async (route) => {
    if (route.request().method() === "GET") await held;
    await route.fallback();
  });
  return release;
}

const sidebarLink = (page: Page, title: string) => page.locator(".sidebar").getByRole("link", { name: title }).first();

test.beforeEach(async ({ page, context }) => {
  await page.setViewportSize({ width: 1300, height: 850 });
  const who = await signIn(context, { email: uniqueEmail("cuj66"), name: "Loader" });
  await page.goto(`/u/${who.accountIndex}/w/${who.slug}`);
});

test("CUJ-66: a revisit paints from cache; a slow first visit shows a skeleton in the page column", async ({ page }) => {
  const alpha = await newPage(page, "Alpha page");
  await newPage(page, "Beta page");

  const releaseRevisit = await holdPage(page, alpha);
  await sidebarLink(page, "Alpha page").click();
  await expect(page.locator(".page-title")).toHaveValue("Alpha page");
  await expect(page.locator(".topbar .crumb.current")).toContainText("Alpha page");
  await expect(page.getByRole("button", { name: "Page actions" })).toBeVisible();
  releaseRevisit();
  await page.unrouteAll({ behavior: "wait" });

  // A reload empties the cache: Alpha is a first visit again.
  await sidebarLink(page, "Beta page").click();
  await expect(page.locator(".page-title")).toHaveValue("Beta page");
  await page.reload();
  await expect(page.locator(".page-title")).toHaveValue("Beta page");
  const column = (await page.locator(".page-title").boundingBox())?.x ?? 0;
  const releaseFirst = await holdPage(page, alpha);
  await sidebarLink(page, "Alpha page").click();
  const skeleton = page.locator(".page-skeleton");
  await expect(skeleton).toBeVisible();
  expect((await skeleton.boundingBox())?.x ?? 0).toBeGreaterThanOrEqual(column - 1);
  await expect(page.getByText("Loading page…")).toHaveCount(0);
  await expect(page.locator(".topbar .crumb")).toHaveCount(0);
  releaseFirst();
  await expect(page.locator(".page-title")).toHaveValue("Alpha page");
});

test("CUJ-66: the comments drawer leaves the top bar usable and returns focus", async ({ page }) => {
  await newPage(page, "Drawer page");
  const button = page.getByRole("button", { name: "Comments", exact: true });
  const drawer = page.getByRole("region", { name: "Comments panel" });

  await button.click();
  await expect(drawer).toBeVisible();
  const onTop = await button.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  });
  expect(onTop).toBe(true);
  await button.click();
  await expect(drawer).toBeHidden();

  await button.focus();
  await page.keyboard.press("Enter");
  await expect(drawer.getByRole("textbox", { name: "Comment on this page" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(button).toBeFocused();
});

test("CUJ-66: a database page names the browser tab", async ({ page }) => {
  await newPage(page, "Plain page");
  await expect(page).toHaveTitle("Plain page");
  await page.locator('.bn-editor[contenteditable="true"]').click();
  await page.keyboard.type("/database");
  await page.getByRole("option", { name: /Full-page database/i }).first().click();
  await expect(page.locator(".db-title")).toBeVisible();
  await page.locator(".db-title").fill("Event Planner");
  await expect(page).toHaveTitle("Event Planner");
});
