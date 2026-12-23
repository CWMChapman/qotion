import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 }, colorScheme: "light" });

const html = (page: Page) => page.locator("html");
const token = (page: Page, name: string) =>
  html(page).evaluate((el, prop) => getComputedStyle(el).getPropertyValue(prop).trim(), name);

type Rgba = [number, number, number, number];

/** What the browser makes of a token, as rgba channels. */
async function channels(page: Page, name: string): Promise<Rgba> {
  const value = await page.evaluate((prop) => {
    const probe = document.body.appendChild(document.createElement("span"));
    probe.style.color = `var(${prop})`;
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);
  const [r = 0, g = 0, b = 0, a = 1] = (value.match(/[\d.]+/g) ?? []).map(Number);
  return [r, g, b, a];
}

/** WCAG contrast of `fg`, composited over the opaque `bg`. */
function contrast(fg: Rgba, bg: Rgba): number {
  const luminance = (rgb: number[]) => {
    const [r = 0, g = 0, b = 0] = rgb.map((c) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const over = [0, 1, 2].map((i) => (fg[i] ?? 0) * fg[3] + (bg[i] ?? 0) * (1 - fg[3]));
  return (luminance(over) + 0.05) / (luminance(bg.slice(0, 3)) + 0.05);
}

async function signInHome(page: Page): Promise<string> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj148"), name: "Token Greys" });
  const base = `/u/${user.accountIndex}/w/${user.slug}`;
  await page.goto(`${base}/settings/appearance`);
  await expect(html(page)).toHaveAttribute("data-accent", "neutral");
  return base;
}

async function pick(page: Page, name: "Light" | "Dark" | "Blue" | "Teal"): Promise<void> {
  const button = page.getByRole("button", { name, exact: true });
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
}

test.describe("CUJ-148 colour tokens", () => {
  test("the neutral accent selects in blue in both themes; a colour accent selects in itself at 22%", async ({ page }) => {
    await signInHome(page);
    for (const mode of ["Light", "Dark"] as const) {
      await pick(page, mode);
      await expect(html(page)).toHaveAttribute("data-theme", mode.toLowerCase());
      expect(await token(page, "--selection-bg")).toMatch(/^(rgb\(35 131 226 \/ 28%\)|rgba\(35, ?131, ?226, ?0?\.28\)|#2383e247)$/);
    }
    for (const [accent, hue] of [["Teal", "175"], ["Blue", "211"]] as const) {
      await pick(page, accent);
      await expect(html(page)).toHaveAttribute("data-accent", accent.toLowerCase());
      expect(await token(page, "--selection-bg")).toMatch(new RegExp(`^hsl\\(${hue} .*/ 22%\\)$`));
    }
    await pick(page, "Light");
    await expect(html(page)).toHaveAttribute("data-theme", "light");
    expect(await token(page, "--selection-bg")).toMatch(/^hsl\(211 .*\/ 22%\)$/);
  });

  test("dark mode uses Notion's greys, readable on the page background", async ({ page }) => {
    await signInHome(page);
    await pick(page, "Dark");
    await expect(html(page)).toHaveAttribute("data-theme", "dark");

    const bg = await channels(page, "--bg");
    const text = await channels(page, "--text");
    const text3 = await channels(page, "--text-3");
    expect(bg).toEqual([25, 25, 25, 1]);
    expect(await channels(page, "--sidebar-bg")).toEqual([32, 32, 32, 1]);
    expect(text).toEqual([255, 255, 255, 0.81]);
    expect(await channels(page, "--text-2")).toEqual([255, 255, 255, 0.46]);
    expect(text3).toEqual([125, 122, 117, 1]);
    expect(contrast(text, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(text3, bg)).toBeGreaterThanOrEqual(3);
  });
});
