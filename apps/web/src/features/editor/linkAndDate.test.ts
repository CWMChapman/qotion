import { PageId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { dateMentionLabel } from "./inline/DateMention.tsx";
import { linkTargets, typedHref } from "./linkTargets.ts";
import { toDateItems, withDateItems, type PageItem } from "./mentions/items.ts";

const id = (n: number) => PageId.parse(`01950000-0000-7000-8000-00000000001${n}`);
const pages = ["Roadmap", "VO notes", "example.org plan"].map((title, n) => ({ id: id(n), title, icon: null }));
const titles = (value: string) => {
  const found = linkTargets({ value, pages, recent: [], currentPageId: id(0) });
  return [found.items.map((item) => item.title), found.preset];
};

describe("link field", () => {
  it("searches pages, presetting a match only for words", () => {
    expect(titles("vo")).toEqual([["VO notes"], 0]);
    expect(titles("")).toEqual([["VO notes", "example.org plan"], -1]);
    expect(titles("example.org")).toEqual([["example.org plan"], -1]);
    expect(titles("https://a.test/x")).toEqual([[], -1]);
  });

  it("links typed URLs only", () => {
    expect(typedHref("example.org/abc")).toBe("https://example.org/abc");
    expect(typedHref("no such page")).toBeNull();
    expect(typedHref("roadmapp")).toBeNull();
    expect(typedHref("javascript:alert(1)")).toBeNull();
  });
});

describe("date mentions", () => {
  // 20:00 UTC on the 31st is already January 1st in Kolkata.
  const ctx = { now: new Date("2026-12-31T20:00:00Z"), zone: "Asia/Kolkata" };

  it("offers the day words in the viewer's zone", () => {
    expect(toDateItems("Today", ctx).map((i) => i.date)).toEqual(["2027-01-01"]);
    expect(toDateItems("tom", ctx).map((i) => i.date)).toEqual(["2027-01-02"]);
    expect(toDateItems("yes", ctx).map((i) => i.date)).toEqual(["2026-12-31"]);
    expect(toDateItems("t", ctx)).toEqual([]);
    const page: PageItem = { kind: "page", key: "p", title: "Tomatoes", pageId: id(0), icon: null };
    expect(withDateItems([page], "to", ctx).map((i) => i.title)).toEqual(["Tomatoes", "Today", "Tomorrow"]);
    expect(withDateItems([page], "tom", ctx).map((i) => i.title)).toEqual(["Tomorrow", "Tomatoes"]);
  });

  it("labels near days by name and others in full", () => {
    const label = (date: string) => dateMentionLabel(date, ctx.now, ctx.zone);
    expect(["2027-01-01", "2027-01-02", "2026-12-31", "2026-03-05", ""].map(label)).toEqual([
      "@Today",
      "@Tomorrow",
      "@Yesterday",
      "@March 5, 2026",
      "@date",
    ]);
  });
});
