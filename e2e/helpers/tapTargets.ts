import type { Page } from "@playwright/test";

export interface TapReport {
  /** Visible controls under 44px (`WxH selector "name"`) or covering a neighbour (`overlaps ...`). */
  offenders: string[];
  /** Links inside running text, exempt from the tap-target minimum. */
  textLinks: string[];
}

/**
 * Hit-tests every visible interactive element: walks out from its centre with `elementFromPoint`,
 * so pseudo-element padding counts and clipping or overlapping neighbours count against it.
 * A passing target whose hit area spills onto a neighbour's visual box is reported as `overlaps`.
 * Elements covered at every probe point (behind a sheet or scrim) are not tappable and are skipped.
 */
export function auditTapTargets(page: Page): Promise<TapReport> {
  return page.evaluate(() => {
    const SELECTOR =
      'button, a[href], input, select, textarea, summary, [role="button"], [role="menuitem"], [role="menuitemcheckbox"], ' +
      '[role="menuitemradio"], [role="tab"], [role="checkbox"], [role="switch"], [role="option"], [tabindex]:not([tabindex="-1"])';
    const MIN = 44;
    const offenders: string[] = [];
    const textLinks: string[] = [];

    const describe = (el: Element) => {
      const cls = (el.getAttribute("class") ?? "").trim().split(/\s+/).slice(0, 3).join(".");
      const parent = el.parentElement?.closest("[class]")?.getAttribute("class")?.trim().split(/\s+/)[0] ?? "";
      const name = (el.getAttribute("aria-label") ?? el.getAttribute("placeholder") ?? el.textContent ?? "").trim().slice(0, 30);
      return `.${parent} ${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""} "${name}"`;
    };

    const inRunningText = (el: Element) =>
      el.tagName === "A" &&
      getComputedStyle(el).display === "inline" &&
      [...(el.closest("p, li, .bn-inline-content, span, div")?.childNodes ?? [])].some(
        (node) => node !== el && node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "",
      );

    const controls = [...document.querySelectorAll<HTMLElement>(SELECTOR)].filter(
      (el) => !el.closest("[inert]") && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
    );
    /** The other tappable control whose visual box holds the point, if any. */
    const neighbourAt = (el: Element, x: number, y: number) =>
      controls.find((other) => {
        if (other === el || other.contains(el) || el.contains(other)) return false;
        const box = other.getBoundingClientRect();
        if (box.width <= 1 || x < box.left || x > box.right || y < box.top || y > box.bottom) return false;
        // A control behind a sheet or scrim is not a neighbour: part of it must still be reachable.
        return [0.15, 0.5, 0.85].some((f) => {
          const hit = document.elementFromPoint(box.left + box.width * f, box.top + box.height / 2);
          return hit !== null && other.contains(hit);
        });
      });

    /** Probes 4px outside each side: a hit there that lands on a neighbour's box steals its taps. */
    const reportSpills = (el: Element, rect: DOMRect, mine: (x: number, y: number) => boolean) => {
      const midX = rect.left + rect.width / 2;
      const midY = rect.top + rect.height / 2;
      const outside: Array<[number, number]> = [
        [rect.left - 4, midY], [rect.right + 4, midY], [midX, rect.top - 4], [midX, rect.bottom + 4],
      ];
      for (const [x, y] of outside) {
        const other = mine(x, y) ? neighbourAt(el, x, y) : undefined;
        if (other) offenders.push(`overlaps ${describe(el)} -> ${describe(other)}`);
      }
    };

    for (const el of document.querySelectorAll<HTMLElement>(SELECTOR)) {
      if (el.closest("[inert]")) continue;
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      let rect = el.getBoundingClientRect();
      // 1px boxes are the visually-hidden pattern (file inputs, screen-reader controls).
      if (rect.width <= 1 || rect.height <= 1) continue;
      // Centred both ways: a table column left flush with the screen edge would lose half its hit area to it.
      el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      rect = el.getBoundingClientRect();
      const labels = el instanceof HTMLInputElement ? [...(el.labels ?? [])] : [];
      const mine = (x: number, y: number) => {
        const hit = document.elementFromPoint(x, y);
        return hit !== null && (el.contains(hit) || labels.some((label) => label.contains(hit)));
      };
      const probes: Array<[number, number]> = [
        [0.5, 0.5], [0.15, 0.5], [0.85, 0.5], [0.5, 0.2], [0.5, 0.8], [0.1, 0.15], [0.9, 0.85],
      ];
      const found = probes
        .map(([fx, fy]) => [rect.left + rect.width * fx, rect.top + rect.height * fy] as const)
        .find(([x, y]) => mine(x, y));
      if (found === undefined) continue;
      const [x, y] = found;
      const reach = (dx: number, dy: number) => {
        let n = 0;
        while (n < MIN && mine(x + dx * (n + 1), y + dy * (n + 1))) n += 1;
        return n;
      };
      const width = reach(-1, 0) + reach(1, 0) + 1;
      const height = reach(0, -1) + reach(0, 1) + 1;
      // Half a pixel of rounding on each edge.
      if (width >= MIN - 1 && height >= MIN - 1) {
        reportSpills(el, rect, mine);
        continue;
      }
      if (inRunningText(el)) textLinks.push(describe(el));
      else offenders.push(`${Math.min(width, MIN)}x${Math.min(height, MIN)} ${describe(el)}`);
    }
    return { offenders: [...new Set(offenders)], textLinks: [...new Set(textLinks)] };
  });
}
