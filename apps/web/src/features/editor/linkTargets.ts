// What the link field offers for the text typed in it: pages to link, or a URL.
import { isAllowedHref } from "@tn/core/contracts";
import { toPageItems, type PageCandidate, type PageItem } from "./mentions/items.ts";
import { normalizeUrl } from "./mobileBarActions.ts";

/** A scheme, a path or a dotted host: Enter links it as typed rather than the first matching page. */
export function looksLikeUrl(value: string): boolean {
  return /^(\/|#|[a-z][a-z0-9+.-]*:)/i.test(value) || /^[^\s]+\.[^\s]{2,}$/.test(value);
}

/** The href for typed text; null when it is not one (a page search, a refused scheme). */
export function typedHref(value: string): string | null {
  const url = normalizeUrl(value);
  return looksLikeUrl(value.trim()) && !/\s/.test(url) && isAllowedHref(url) ? url : null;
}

export interface LinkTargetsInput {
  value: string;
  pages: readonly PageCandidate[];
  recent: readonly string[];
  currentPageId?: string;
}

export function linkTargets({ value, pages, recent, currentPageId }: LinkTargetsInput): { items: PageItem[]; preset: number } {
  const query = value.trim();
  const items = toPageItems({ pages, query, recent, currentPageId });
  // An empty field lists recent pages, but Enter must not pick one unasked.
  return { items, preset: query === "" || looksLikeUrl(query) || items.length === 0 ? -1 : 0 };
}
