import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

/** jsdom has no `matchMedia`; no query matches, so components render their desktop form. */
function matchNothing(media: string): MediaQueryList {
  return Object.assign(new EventTarget(), { matches: false, media, onchange: null, addListener: () => undefined, removeListener: () => undefined });
}

/**
 * Call once at the top of a `// @vitest-environment jsdom` test file: unmounts rendered trees after each test
 * and stubs `matchMedia`.
 */
export function setupDom(): void {
  window.matchMedia ??= matchNothing;
  afterEach(() => {
    cleanup();
  });
}
