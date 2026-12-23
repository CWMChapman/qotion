import type { Page } from "@playwright/test";

export interface IconOffset {
  /** `tag.class` of the icon and of the element holding the text. */
  icon: string;
  text: string;
  label: string;
  /** Icon centre minus text centre, in px (negative: the icon sits high). */
  dy: number;
}

/**
 * Every visible icon (svg, img, emoji, avatar) inside `root` that has text beside it, with the
 * vertical distance between its centre and the centre of that text's first line.
 */
export async function iconOffsets(page: Page, root: string): Promise<IconOffset[]> {
  return page.evaluate((selector) => {
    const emoji = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\u{FE0F}|\u{200D}|\p{Emoji_Modifier})+$/u;
    // Coloured chips (team and avatar initials) are icons as a box. Plain wrappers are not: the svg
    // or emoji inside them is what the eye sees.
    const chips = ".team-icon, .avatar, .presence-avatar, .mini-avatar";
    const name = (el: Element): string => `${el.tagName.toLowerCase()}.${[...el.classList].join(".")}`;
    const shown = (el: Element): boolean =>
      el.checkVisibility({ visibilityProperty: true, opacityProperty: true });

    const isEmoji = (el: Element): boolean => emoji.test(el.textContent.trim());
    const isIcon = (el: Element): boolean => {
      if (el.parentElement?.closest(`svg, ${chips}`)) return false;
      return el.matches(`svg, img, ${chips}`) || (el.childElementCount === 0 && isEmoji(el));
    };

    /** The icon's box; an emoji is measured by its glyph, like the text beside it. */
    const iconBox = (icon: Element): DOMRect | null => {
      if (!shown(icon)) return null;
      const glyph = document.createRange();
      glyph.selectNodeContents(icon);
      const box = isEmoji(icon) ? glyph.getBoundingClientRect() : icon.getBoundingClientRect();
      return box.width === 0 || box.width > 40 || box.height > 40 ? null : box;
    };

    /** The first line of `node`, when it is text that stands beside `box`, with the gap between them. */
    const beside = (node: Node, icon: Element, box: DOMRect) => {
      const value = (node.textContent ?? "").trim();
      const el = node.parentElement;
      if (el === null || icon.contains(node) || !/[\p{L}\p{N}]/u.test(value)) return null;
      if (!shown(el) || el.closest(chips)) return null;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getClientRects()[0];
      if (rect === undefined || rect.width < 2) return null;
      const gap = Math.max(rect.left - box.right, box.left - rect.right);
      const overlap = Math.min(rect.bottom, box.bottom) - Math.max(rect.top, box.top);
      return gap > -2 && overlap > 2 ? { rect, el, gap, label: value.slice(0, 30) } : null;
    };

    const nearestIn = (host: Element, icon: Element, box: DOMRect) => {
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
      let best: ReturnType<typeof beside> = null;
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const hit = beside(node, icon, box);
        if (hit !== null && hit.gap < (best?.gap ?? 24)) best = hit;
      }
      return best;
    };

    const measure = (icon: Element) => {
      const box = iconBox(icon);
      if (box === null) return [];
      let host = icon.parentElement;
      for (let up = 0; up < 3 && host !== null; up += 1, host = host.parentElement) {
        const hit = nearestIn(host, icon, box);
        if (hit === null) continue;
        const dy = box.top + box.height / 2 - (hit.rect.top + hit.rect.height / 2);
        const parent = icon.parentElement ?? icon;
        return [{ icon: `${name(parent)}>${name(icon)}`, text: name(hit.el), label: hit.label, dy: Math.round(dy * 10) / 10 }];
      }
      return [];
    };

    return [...document.querySelectorAll(selector)]
      .flatMap((scope) => [scope, ...scope.querySelectorAll("*")])
      .filter(isIcon)
      .flatMap(measure);
  }, root);
}
