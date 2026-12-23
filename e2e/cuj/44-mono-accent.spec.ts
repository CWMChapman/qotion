import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const html = (page: Page) => page.locator("html");
const GREY = /^rgb\((\d+), \1, \1\)$/;

/** The computed background of `selector` is a grey: red, green and blue are equal. */
async function expectGreyFill(page: Page, selector: string): Promise<void> {
  const rgb = await page.locator(selector).first().evaluate((el) => getComputedStyle(el).backgroundColor);
  const [r, g, b] = rgb.match(/[\d.]+/g)!.map(Number);
  expect([g, b], rgb).toEqual([r, r]);
}

async function setMode(page: Page, base: string, mode: "Light" | "Dark"): Promise<void> {
  await page.goto(`${base}/settings/appearance`);
  const saved = page.waitForResponse((res) => res.request().method() === "PUT" && res.url().includes("/api/v1/me/prefs"));
  await page.getByRole("button", { name: mode, exact: true }).click();
  await saved;
}

test.describe("CUJ-44 mono accent", () => {
  test("a fresh user gets the neutral accent, and an old unchosen blue is dropped", async ({ page, context }, testInfo) => {
    test.slow(); // walks the database and an editor in both themes: over 30s on a loaded machine
    await page.setViewportSize({ width: 1300, height: 850 });
    // What the old default left behind on a device: a "blue" nobody picked.
    await page.goto("/sign-in");
    await page.evaluate(() => localStorage.setItem("tn:v1:theme", JSON.stringify({ v: 1, accent: "blue" })));
    await page.reload();
    await expect(html(page)).toHaveAttribute("data-accent", "neutral");

    const who = await signIn(context, { email: uniqueEmail("mono"), name: "Mona Chrome" });
    const base = `/u/${who.accountIndex}/w/${who.slug}`;
    const imported = await page.request.post("/api/test/import", {
      headers: {
        Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
        "X-TN-Account": String(who.accountIndex),
        "X-TN-User": who.userId,
      },
      data: { workspaceSlug: who.slug },
    });
    expect(imported.status()).toBe(200);

    for (const mode of ["Light", "Dark"] as const) {
      await setMode(page, base, mode);
      await expect(html(page)).toHaveAttribute("data-accent", "neutral");
      await page.goto(base);
      await page.locator("aside, .sidebar").first().getByText("Event Planner").click({ timeout: 15_000 });
      await expect(page.locator(".new-btn")).toBeVisible({ timeout: 15_000 });
      await expectGreyFill(page, ".new-btn");
      await page.getByRole("button", { name: "Filter", exact: true }).focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      const filter = page.getByRole("button", { name: "Filter", exact: true });
      await expect(filter).toBeFocused();
      await expect(filter).toHaveCSS("outline-style", "solid");
      await expect(filter).toHaveCSS("outline-color", GREY);
      await page.screenshot({ path: testInfo.outputPath(`database-${mode}.png`) });

      await page.locator("aside, .sidebar").first().getByRole("button", { name: /new page/i }).first().click();
      await expect(page.getByLabel("Page title")).toBeVisible();
      const editor = page.locator('.bn-editor[contenteditable="true"]');
      await editor.click({ timeout: 15_000 });
      await page.keyboard.type("A link https://example.com in text ");
      await expect(editor.locator("a")).toBeVisible();
      const underline = await editor.locator("a").first().evaluate((el) => getComputedStyle(el).textDecorationLine);
      expect(underline).toContain("underline");
      // Compare the computed colour: the prod minifier rewrites the token's own text to hex.
      const selection = await editor.evaluate((el) => {
        const probe = el.ownerDocument.body.appendChild(el.ownerDocument.createElement("div"));
        probe.style.backgroundColor = "var(--selection-bg)";
        const color = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return color;
      });
      expect(selection).toBe("rgba(35, 131, 226, 0.28)");
      await page.keyboard.press("Shift+Home");
      await page.screenshot({ path: testInfo.outputPath(`link-selection-${mode}.png`) });
    }
  });

  test("blue stays an option and survives a reload", async ({ page, context }) => {
    const who = await signIn(context, { email: uniqueEmail("monoblue"), name: "Blue Picker" });
    await page.goto(`/u/${who.accountIndex}/w/${who.slug}/settings/appearance`);
    await expect(html(page)).toHaveAttribute("data-accent", "neutral");
    const saved = page.waitForResponse(
      (res) => res.request().method() === "PUT" && (res.request().postData() ?? "").includes('"blue"'),
    );
    await page.getByRole("button", { name: "Blue", exact: true }).click();
    expect((await saved).ok()).toBe(true);
    await page.reload();
    await expect(html(page)).toHaveAttribute("data-accent", "blue");
    await expect(page.getByRole("button", { name: "Blue", exact: true })).toHaveAttribute("aria-pressed", "true");
  });
});
