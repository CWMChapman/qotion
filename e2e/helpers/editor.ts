import type { Locator, Page } from "@playwright/test";

/** The side menu's drag handle of the hovered block; clicking it opens the block menu. */
export const blockHandle = (page: Page): Locator => page.locator(".bn-side-menu").getByTitle(/^Drag to move/);
