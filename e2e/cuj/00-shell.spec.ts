import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    errors.push(`console.error: ${msg.text()} (${msg.location().url})`);
  });
  return errors;
}

test.describe("shell smoke", () => {
  test("renders the shell, creates a page, persists theme, serves OpenAPI, and fits mobile", async ({
    page,
    request,
    context,
  }) => {
    const errors = collectErrors(page);
    const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("shell"), name: "Shell Tester" });
    const ws = `/u/${accountIndex}/w/${slug}`;

    // 1. / -> redirects to the personal workspace; the sidebar lists its Home link and the General teamspace.
    await page.goto("/");
    await expect(page).toHaveURL(ws);
    const sidebar = page.getByRole("navigation", { name: "Sidebar" });
    await expect(sidebar.getByRole("link", { name: "Home" })).toBeVisible();
    await expect(sidebar.getByText("General")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toBeVisible();

    // 2. Styles are loaded (a never-imported CSS file leaves the sidebar an unstyled block).
    const sidebarStyle = await page
      .locator(".sidebar")
      .evaluate((el) => ({ width: getComputedStyle(el).width, bg: getComputedStyle(el).backgroundColor }));
    expect(sidebarStyle.width).toBe("240px");
    expect(sidebarStyle.bg).not.toBe("rgba(0, 0, 0, 0)");
    // Navigating on desktop keeps the sidebar open.
    await sidebar.getByRole("link", { name: "Home" }).click();
    await expect(page.locator(".app")).toHaveClass(/sb-open/);
    await expect(sidebar).toBeVisible();

    // 3. A new page opens from the sidebar and the shell keeps the sidebar and top bar.
    await sidebar.getByRole("button", { name: "New page", exact: true }).click();
    await expect(page).toHaveURL(/\/p\/.+/);
    await expect(page.getByLabel("Page title")).toBeVisible();
    await expect(sidebar).toBeVisible();

    // 4. Appearance settings: Dark theme, swatch accent isolation (O17), reload persistence at domcontentloaded.
    await page.goto(`${ws}/settings/appearance`);
    await page.getByRole("button", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    const tealBg = await page
      .locator('button[data-accent="teal"] .appearance__swatch-dot')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    const blueBg = await page
      .locator('button[data-accent="blue"] .appearance__swatch-dot')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(tealBg).not.toBe(blueBg);

    // No flash: with the app bundle blocked, only the inline boot script in index.html can set the attributes.
    const bootPage = await page.context().newPage();
    await bootPage.route("**/src/app/main.tsx*", (route) => route.abort());
    await bootPage.addInitScript(() => {
      window.localStorage.setItem("tn:v1:theme", JSON.stringify({ v: 1, mode: "dark", accent: "teal", level: "l2" }));
    });
    await bootPage.goto(ws, { waitUntil: "domcontentloaded" });
    const bootAttrs = await bootPage.evaluate(() => {
      const root = document.documentElement;
      return [root.getAttribute("data-theme"), root.getAttribute("data-accent"), root.getAttribute("data-accent-level")];
    });
    expect(bootAttrs).toEqual(["dark", "teal", "l2"]);
    await bootPage.close();

    // 5. OpenAPI 3.1 spec and Scalar docs HTML.
    const openapiRes = await request.get("/api/v1/openapi.json");
    expect(openapiRes.status()).toBe(200);
    const openapiBody = (await openapiRes.json()) as { openapi: string };
    expect(openapiBody.openapi).toMatch(/^3\.1/);

    const docsRes = await request.get("/api/docs");
    expect(docsRes.status()).toBe(200);
    expect(docsRes.headers()["content-type"]).toContain("text/html");

    // 6. Mobile viewport 375x812 -> sidebar closed; the drawer opens, a tapped link navigates and closes it.
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(ws);
    await expect(page.locator(".app")).toHaveClass(/sb-closed/);
    await expect(sidebar).toBeHidden();
    await page.screenshot({ path: test.info().outputPath("mobile-home.png") });

    // The backdrop must not cover the link: tap without force.
    await page.locator(".sb-open-btn").click();
    await expect(page.locator(".app")).toHaveClass(/sb-open/);
    await sidebar.getByRole("link", { name: "Home" }).click();
    await expect(page.locator(".app")).toHaveClass(/sb-closed/);

    expect(errors).toEqual([]);
  });
});
