import type { BrowserContext } from "@playwright/test";

/**
 * Makes every page in `context` behave like an insecure origin (plain http on a tailnet or LAN address):
 * `crypto.randomUUID`, `navigator.locks` and `navigator.serviceWorker` do not exist there, and the
 * preview is opened that way from a phone. The UI must still work.
 */
export async function simulateInsecureOrigin(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
    Object.defineProperty(Navigator.prototype, "locks", { value: undefined, configurable: true });
    delete (Navigator.prototype as unknown as Record<string, unknown>)["serviceWorker"];
  });
}
