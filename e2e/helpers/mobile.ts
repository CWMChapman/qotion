import { devices, expect, type Page } from "@playwright/test";

// `defaultBrowserType` is dropped: `test.use` throws on it inside a describe block.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const { defaultBrowserType: _ignored, ...pixel7Profile } = devices["Pixel 7"];

/** `test.use(pixel7)`: the Pixel 7 profile, which runs on chromium. */
export const pixel7 = pixel7Profile;

/** iPhone 14 metrics on chromium (WebKit is not installed, so the device itself cannot be used). */
export const iphone14 = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  userAgent: devices["iPhone 14"].userAgent,
};

/** Opens the phone drawer from the top bar's menu button. */
export async function openDrawer(page: Page): Promise<void> {
  await page.locator(".sb-open-btn").tap();
  await expect(page.locator(".app")).toHaveClass(/sb-open/);
  // The slide-in is over.
  await expect.poll(async () => (await page.locator(".sidebar").boundingBox())?.x).toBe(0);
}
