// CUJ-7: create, rename, nest, move, duplicate, reorder, favorites and Private, each checked live
// in a second member's sidebar. Single-user menu actions, drop indicators and the Move picker are covered by
// e2e/cuj/20, 22, 67, 71, 73; Private creation by e2e/cuj/14-private-pages.
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";

const check = expect.configure({ soft: true, timeout: 15_000 });
const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
const sidebar = (page: Page): Locator => page.getByRole("navigation", { name: "Sidebar" });
const sbRow = (page: Page, id: string): Locator => sidebar(page).locator(`.sb-row[data-page-id="${id}"]`);
const general = (page: Page): Locator => sidebar(page).locator(".sb-team-section", { hasText: "General" });
const priv = (page: Page): Locator => sidebar(page).getByTestId("private-section");
const BODY = ".ProseMirror[contenteditable=true]";
const idOf = (page: Page): string => new URL(page.url()).pathname.split("/").at(-1) ?? "";

async function newVia(page: Page, click: () => Promise<void>, title: string): Promise<string> {
  const before = page.url();
  await click();
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const id = idOf(page);
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes(`/pages/${id}`) && r.ok());
  await page.getByLabel("Page title").fill(title);
  await saved;
  await expect(sbRow(page, id).first()).toContainText(title);
  return id;
}

async function drag(page: Page, source: string, { target, zone }: { target: string; zone: "before" | "inside" | "after" }): Promise<void> {
  const box = await sbRow(page, target).boundingBox();
  if (box === null) throw new Error("drop target is not visible");
  const y = zone === "before" ? 3 : zone === "after" ? box.height - 3 : box.height / 2;
  const moved = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/move"), { timeout: 10_000 });
  await sbRow(page, source).dragTo(sbRow(page, target), { targetPosition: { x: 60, y } });
  expect((await moved).ok()).toBe(true);
}

/** Order of `ids` as they appear inside a sidebar section. */
async function order(section: Locator, ids: string[]): Promise<string[]> {
  const all = await section.locator(".sb-row[data-page-id]").evaluateAll((els) => els.map((e) => e.getAttribute("data-page-id") ?? ""));
  return all.filter((id) => ids.includes(id));
}

async function expand(page: Page, title: string): Promise<void> {
  const button = sidebar(page).getByRole("button", { name: `Expand ${title}`, exact: true }).first();
  await button.click({ timeout: 8_000 }).catch(() => undefined);
}

test("core CUJ-7: tree edits show live for a second member; favorites and Private stay personal", async ({ page, context, browser }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1300, height: 850 });
  const tag = randomBytes(3).toString("hex");
  const a = await signIn(context, { email: uniqueEmail("core07a"), name: "Alice Tree" });
  const headers = (u: SignedIn): Record<string, string> => ({
    Origin: origin,
    "X-TN-Account": String(u.accountIndex),
    "X-TN-User": u.userId,
    "X-TN-Mutation-Id": randomUUID(),
  });
  const res = await page.request.post("/api/v1/workspaces", { headers: headers(a), data: { name: `Tree ${tag}` } });
  expect(res.ok()).toBe(true);
  const { workspace } = (await res.json()) as { workspace: { slug: string } };
  const email = uniqueEmail("core07b");
  await seedMember(page.request, { workspaceSlug: workspace.slug, email, name: "Bob Tree", role: "member" });
  const contextB = await browser.newContext({ viewport: { width: 1300, height: 850 } });
  const b = await signIn(contextB, { email, name: "Bob Tree" });
  const B = await contextB.newPage();
  await page.goto(`/u/${a.accountIndex}/w/${workspace.slug}`);
  const homeB = `/u/${b.accountIndex}/w/${workspace.slug}`;
  await B.goto(homeB);
  await expect(general(B)).toBeVisible();

  // Create
  const plus = () => page.getByRole("button", { name: "New page in General", exact: true }).click();
  const [t1, t2, t3] = [`One${tag}`, `Two${tag}`, `Three${tag}`];
  const one = await newVia(page, plus, t1);
  const two = await newVia(page, plus, t2);
  const three = await newVia(page, plus, t3);
  for (const [id, t] of [[one, t1], [two, t2], [three, t3]] as const) {
    await check(sbRow(B, id), `create live: ${t}`).toContainText(t);
  }

  // Rename (title) with the page open for B
  await B.goto(`${homeB}/p/${one}`);
  await check(B.getByLabel("Page title")).toHaveValue(t1);
  await page.goto(`/u/${a.accountIndex}/w/${workspace.slug}/p/${one}`);
  const r1 = `Uno${tag}`;
  await page.getByLabel("Page title").fill(r1);
  await check(sbRow(B, one), "rename live in B sidebar").toContainText(r1);
  await check(B.getByLabel("Page title"), "rename live in B open page").toHaveValue(r1);

  // Reorder by drag
  const ids = [one, two, three];
  const initial = await order(general(page), ids);
  const [first, , last] = initial as [string, string, string];
  await drag(page, last, { target: first, zone: "before" });
  const expected = [last, ...initial.slice(0, 2)];
  await check.poll(() => order(general(page), ids), { message: "reorder (before) for A" }).toEqual(expected);
  await check.poll(() => order(general(B), ids), { message: "reorder live for B" }).toEqual(expected);
  await drag(page, last, { target: expected[2]!, zone: "after" });
  await check.poll(() => order(general(page), ids), { message: "reorder (after) for A" }).toEqual(initial);
  await drag(page, last, { target: first, zone: "before" });
  await page.reload();
  await check.poll(() => order(general(page), ids), { message: "reorder persists after reload" }).toEqual(expected);

  // Nest by drag, and by "+"
  await drag(page, two, { target: one, zone: "inside" });
  await expand(page, r1);
  await check(sbRow(page, two), "nested child visible for A").toBeVisible();
  await expand(B, r1);
  await check(sbRow(B, two), "nested child visible for B").toBeVisible();
  await check(B.locator("header").first()).toContainText(r1);
  await sbRow(page, two).hover();
  const gc = `Grand${tag}`;
  const grand = await newVia(page, () => sbRow(page, two).getByRole("button", { name: `Add sub-page in ${t2}` }).click(), gc);
  await expand(B, t2);
  await check(sbRow(B, grand), "grandchild live for B").toContainText(gc);
  await page.reload();
  await expand(page, r1);
  await expand(page, t2);
  await check(sbRow(page, grand), "nesting persists").toBeVisible();
  await check(page.locator("header").first(), "breadcrumb shows ancestors").toContainText(r1);

  // Duplicate with sub-pages and body
  await page.goto(`/u/${a.accountIndex}/w/${workspace.slug}/p/${one}`);
  await page.locator(`${BODY} .bn-inline-content`).first().click();
  await page.keyboard.type(`body ${tag}`);
  await page.waitForTimeout(1_000);
  const beforeDup = page.url();
  await page.getByRole("button", { name: "Page actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect.poll(() => page.url()).not.toBe(beforeDup);
  const copy = idOf(page);
  await check(page.getByLabel("Page title")).toHaveValue(`${r1} (copy)`);
  await check(page.locator(".bn-editor"), "duplicate keeps body").toContainText(`body ${tag}`);
  await check(sbRow(B, copy), "duplicate live for B").toContainText(`${r1} (copy)`);
  await expand(page, `${r1} (copy)`);
  await expand(page, r1);
  await check(sidebar(page).locator(".sb-row", { hasText: t2 }), "duplicate shows its sub-page without a reload").toHaveCount(2);
  await expand(B, `${r1} (copy)`);
  await check(sidebar(B).locator(".sb-row", { hasText: t2 }), "duplicate sub-page live for B").toHaveCount(2);

  // Move back to the teamspace root through the dialog
  await page.goto(`/u/${a.accountIndex}/w/${workspace.slug}/p/${two}`);
  await page.getByRole("button", { name: "Page actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Move to…" }).click();
  await page.getByRole("dialog", { name: "Move page to" }).getByRole("option", { name: "General", exact: true }).click();
  await check(page.locator("header").first(), "move to root updates crumbs").not.toContainText(r1);
  await check(B.locator("header").first()).toBeVisible();
  await check(sbRow(B, two), "moved page still listed for B").toBeVisible();

  // Favorites: personal, ordered, persistent, follow renames
  for (const id of [three, two]) {
    await sbRow(page, id).first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Add to Favorites" }).click();
  }
  const favs = sidebar(page).getByRole("region", { name: "Favorites" });
  const favIds = (): Promise<string[]> =>
    favs.locator("[data-favorite-id]").evaluateAll((els) => els.map((e) => e.getAttribute("data-favorite-id") ?? ""));
  await check.poll(favIds, { message: "favorites added" }).toEqual([three, two]);
  await favs.locator(`[data-favorite-id="${two}"]`).dragTo(favs.locator(`[data-favorite-id="${three}"]`), { targetPosition: { x: 60, y: 3 } });
  await check.poll(favIds, { message: "favorites reorder by drag" }).toEqual([two, three]);
  await page.reload();
  await check.poll(favIds, { message: "favorites order persists" }).toEqual([two, three]);
  await B.reload();
  await expect(general(B)).toBeVisible();
  await check(sidebar(B).locator("[data-favorite-id]"), "favorites are per user").toHaveCount(0);

  // Private: moving in removes it for B live, moving out brings it back
  await B.goto(`${homeB}/p/${three}`);
  await expect(B.getByLabel("Page title")).toHaveValue(t3);
  const moveViaMenu = async (target: string): Promise<void> => {
    await sbRow(page, three).first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move to…" }).click();
    await page.getByRole("menu", { name: "Move to" }).getByRole("menuitem", { name: target }).click();
  };
  await moveViaMenu("Private");
  await check(priv(page).locator(`.sb-row[data-page-id="${three}"]`), "A sees it under Private").toBeVisible();
  await check(sbRow(B, three), "B sidebar loses it live").toHaveCount(0);
  await check(B.getByLabel("Page title"), "B open tab loses access live").toHaveCount(0);
  await B.reload();
  await check(B.getByText(/not found|doesn't exist|no access/i).first(), "B URL says not found").toBeVisible();
  await B.goto(homeB);
  await moveViaMenu("General");
  await check(general(page).locator(`.sb-row[data-page-id="${three}"]`)).toBeVisible();
  await check(sbRow(B, three), "B gets it back live").toBeVisible();
  // The top button follows the open page's teamspace, so start from Home.
  await page.goto(`/u/${a.accountIndex}/w/${workspace.slug}`);
  const secret = `Secret${tag}`;
  const s = await newVia(page, () => sidebar(page).getByRole("button", { name: "New page", exact: true }).click(), secret);
  await check(priv(page).locator(`.sb-row[data-page-id="${s}"]`), "top New page lands in Private").toBeVisible();
  await check(sbRow(B, s), "B never sees private page").toHaveCount(0);
  await contextB.close();
});
