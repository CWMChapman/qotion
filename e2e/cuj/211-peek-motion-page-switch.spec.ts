// CRIT-5 (peek slides in and out), CRIT-6 (title and body paint together), CRIT-10 (dark sidebar step).
import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1440, height: 813 } });

async function seed(context: BrowserContext): Promise<{ user: SignedIn; home: string; database: string }> {
  const user = await signIn(context, { email: uniqueEmail("motion"), name: "Motion Tester" });
  const headers = (): Record<string, string> => ({
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  });
  const base = `/api/v1/workspaces/${user.workspaceId}`;
  const tree = (await (await context.request.get(`${base}/pages/tree`, { headers: headers() })).json()) as { teams: Array<{ id: string }> };
  const created = await context.request.post(`${base}/collections`, {
    headers: headers(),
    data: { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Motion base" },
  });
  const database = ((await created.json()) as { collection: { id: string } }).collection.id;
  const row = await context.request.post(`${base}/collections/${database}/rows`, { headers: headers(), data: { props: {} } });
  expect(row.ok(), await row.text()).toBe(true);
  return { user, home: `/u/${user.accountIndex}/w/${user.slug}`, database };
}

/** Records the animations that run on the peek and on the copy a close leaves behind. */
async function watchPeekAnimations(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { motion: string[] }).motion = seen;
    document.addEventListener("animationstart", (event) => {
      const node = event.target;
      if (!(node instanceof Element) || !node.classList.contains("peek")) return;
      seen.push(`${node.classList.contains("sheet-root--leaving") ? "out" : "in"}:${event.animationName}`);
    });
  });
}

const motion = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { motion: string[] }).motion);

async function openFirstRow(page: Page): Promise<void> {
  const row = page.locator(".t-row.t-body").first();
  await row.hover();
  await row.locator(".open-btn").click();
}

test("the peek slides in and out, not with reduced motion, and an empty row says where to write", async ({ page, context }) => {
  const { home, database } = await seed(context);
  await page.goto(`${home}/p/${database}`);
  await expect(page.locator(".t-row.t-body")).toHaveCount(1, { timeout: 20_000 });
  await watchPeekAnimations(page);
  const peek = page.getByRole("complementary", { name: "Row peek" });

  await openFirstRow(page);
  await expect(peek.locator(".bn-editor")).toBeVisible({ timeout: 15_000 });
  const hint = () =>
    peek.locator('.bn-block-content[data-content-type="paragraph"]').first().evaluate((el) => getComputedStyle(el, "::after").content);
  expect(await hint()).toBe('"Click here to write"');
  await peek.getByRole("button", { name: "Close peek" }).click();
  await expect.poll(() => motion(page)).toEqual(["in:peek-in", "out:peek-out"]);
  await expect(page.locator(".peek")).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await openFirstRow(page);
  await expect(peek.getByLabel("Row title")).toBeVisible();
  await peek.getByRole("button", { name: "Close peek" }).click();
  await expect(page.locator(".peek")).toHaveCount(0);
  expect(await motion(page)).toHaveLength(2);

  // A center peek's dimming fades out with the panel instead of vanishing first.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openFirstRow(page);
  await peek.getByRole("button", { name: "Switch peek mode" }).click();
  await page.getByRole("menuitemradio", { name: "Center peek" }).click();
  await expect(peek).toHaveClass(/peek--center/);
  await page.evaluate(() => {
    document.addEventListener("animationstart", (event) => {
      const node = event.target as Element;
      if (node.matches(".peek-backdrop.sheet-root--leaving")) document.body.dataset["dimming"] = event.animationName;
    });
  });
  await peek.getByRole("button", { name: "Close peek" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-dimming", "peek-fade");
  await expect(page.locator(".peek-backdrop")).toHaveCount(0);
});

test("a page just created shows its title while the body is still on its way", async ({ page, context }) => {
  const { home } = await seed(context);
  // The collab socket never answers, so the editor skeleton stays.
  await page.routeWebSocket(/\/collab/, () => {});
  await page.goto(home);
  await page.getByRole("button", { name: "New page in General" }).click();
  await expect(page.locator(".page-inner .editor-skeleton").first()).toBeVisible();
  const title = page.getByLabel("Page title");
  await expect(title).toBeFocused();
  await expect(page.locator(".page-inner")).toHaveCSS("animation-name", "none");
  // Typing never hides the text under the caret; a titled page left alone waits for its body again.
  await title.fill("Typed");
  await expect(title).toBeFocused();
  await expect(page.locator(".page-inner")).toHaveCSS("animation-name", "none");
  await title.blur();
  await expect(page.locator(".page-inner")).toHaveCSS("animation-name", "page-reveal");
});

test("switching pages never paints the new title over an empty body", async ({ page, context }) => {
  const { home } = await seed(context);
  await page.goto(home);
  const sidebar = page.getByRole("navigation", { name: "Sidebar" });
  const title = page.locator(".page-inner textarea").first();
  const body = page.locator(".page-inner .page-body .bn-editor");
  for (const name of ["Alpha", "Beta"]) {
    await page.getByRole("button", { name: "New page in General" }).click();
    await expect(title).toHaveValue("");
    await title.fill(`${name} page`);
    await body.click();
    await page.keyboard.type(`${name} body`);
    await expect(sidebar.getByRole("link", { name: `${name} page` }).first()).toBeVisible();
  }
  // The first round loads over the network, the second paints from the page cache.
  for (const name of ["Alpha", "Beta", "Alpha"]) {
    await page.evaluate((target) => {
      const bad: number[] = [];
      (window as unknown as { bad: number[] }).bad = bad;
      let frame = 0;
      delete document.body.dataset["sampled"];
      const sample = (): void => {
        const column = document.querySelector<HTMLElement>(".page-inner");
        const heading = column?.querySelector("textarea");
        if (column && heading?.value === `${target} page` && getComputedStyle(column).opacity !== "0") {
          const text = column.querySelector(".page-body .bn-editor")?.textContent ?? "";
          if (!text.includes(`${target} body`)) bad.push(frame);
        }
        if (++frame < 120) requestAnimationFrame(sample);
        else document.body.dataset["sampled"] = target;
      };
      requestAnimationFrame(sample);
    }, name);
    await sidebar.getByRole("link", { name: `${name} page` }).first().click();
    await expect(body).toContainText(`${name} body`);
    await expect(page.locator("body")).toHaveAttribute("data-sampled", name, { timeout: 10_000 });
    expect(await page.evaluate(() => (window as unknown as { bad: number[] }).bad), name).toEqual([]);
  }
});

test("dark sidebar stays one step off the content at every accent level", async ({ page, context }) => {
  const { home } = await seed(context);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(home);
  await expect(page.locator(".sidebar").first()).toBeVisible({ timeout: 20_000 });
  for (const level of ["l1", "l2", "l3"]) {
    // Set on the root as the theme store does; the account's own sync would race a stored preference.
    await page.locator("html").evaluate((el, value) => el.setAttribute("data-accent-level", value), level);
    await expect(page.locator(".sidebar").first()).toHaveCSS("background-color", "rgb(32, 32, 32)");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(25, 25, 25)");
  }
});
