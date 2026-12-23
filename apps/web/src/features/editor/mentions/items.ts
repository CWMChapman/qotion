import type { MentionableUser, PageId } from "@tn/core/contracts";
import { resolveRelative, type DayContext } from "@tn/core/domain";

export const PAGE_ITEMS_MAX = 5;

export interface PersonItem {
  kind: "person";
  key: string;
  title: string;
  userId: string;
}

export interface PageItem {
  kind: "page";
  key: string;
  title: string;
  pageId: string;
  icon: string | null;
}

export interface DateItem {
  kind: "date";
  key: string;
  title: string;
  /** YYYY-MM-DD. */
  date: string;
}

export type MentionItem = PersonItem | PageItem | DateItem;

const DATE_WORDS = ["today", "tomorrow", "yesterday"] as const;
/** From this many letters a date word goes above people and pages; shorter queries are likelier names. */
const DATE_FIRST_AT = 3;

/** The date rows whose word starts with the query (two letters at least). */
export function toDateItems(query: string, ctx: DayContext): DateItem[] {
  const q = query.toLocaleLowerCase();
  if (q.length < 2) return [];
  return DATE_WORDS.filter((word) => word.startsWith(q)).map((word) => ({
    kind: "date",
    key: `date:${word}`,
    title: word.charAt(0).toUpperCase() + word.slice(1),
    date: resolveRelative(word, ctx),
  }));
}

export function withDateItems(others: readonly MentionItem[], query: string, ctx: DayContext): MentionItem[] {
  const dates = toDateItems(query, ctx);
  return query.length >= DATE_FIRST_AT ? [...dates, ...others] : [...others, ...dates];
}

/** Suggestion rows for the @ menu: the title is the member's name, rendered as text only. */
export function toMentionItems(users: readonly MentionableUser[]): PersonItem[] {
  return users.map((user) => ({ kind: "person", key: user.id, title: user.name, userId: user.id }));
}

export interface PageCandidate {
  id: PageId;
  title: string;
  icon: string | null;
}

export interface PageMatchInput {
  pages: readonly PageCandidate[];
  query: string;
  /** Most recently visited first. */
  recent: readonly string[];
  /** The open page, which is never offered. */
  currentPageId?: string;
}

/** Title matches, best first: titles starting with the query, then recently visited ones, then store order. */
export function toPageItems({ pages, query, recent, currentPageId }: PageMatchInput): PageItem[] {
  const q = query.trim().toLocaleLowerCase();
  const recency = (id: string): number => {
    const index = recent.indexOf(id);
    return index === -1 ? recent.length : index;
  };
  return pages
    .map((page) => ({ page, title: page.title || "Untitled" }))
    .filter(({ page, title }) => page.id !== currentPageId && title.toLocaleLowerCase().includes(q))
    .map((match) => ({ ...match, prefix: match.title.toLocaleLowerCase().startsWith(q) ? 0 : 1 }))
    .sort((a, b) => a.prefix - b.prefix || recency(a.page.id) - recency(b.page.id))
    .slice(0, PAGE_ITEMS_MAX)
    .map(({ page, title }) => ({ kind: "page", key: `page:${page.id}`, title, pageId: page.id, icon: page.icon }));
}
