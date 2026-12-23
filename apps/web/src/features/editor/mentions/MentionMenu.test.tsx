// @vitest-environment jsdom
import { PageId, UserId } from "@tn/core/contracts";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../test/dom.ts";
import { insertMention } from "./insertMention.ts";
import { MentionList } from "./MentionList.tsx";
import { insertPageMention } from "./insertPageMention.ts";
import { toMentionItems, toPageItems, type MentionItem } from "./items.ts";
import { pageIdOfUrl } from "./pastePageLink.ts";

setupDom();

const ANNA = UserId.parse("01950000-0000-7000-8000-000000000001");
const ANTON = UserId.parse("01950000-0000-7000-8000-000000000002");
const users = [
  { id: ANNA, name: "Anna Lee", image: null },
  { id: ANTON, name: "Anton Ray", image: null },
];

describe("MentionList", () => {
  it("renders member names as text", () => {
    const items = toMentionItems(users);
    render(<MentionList items={items} selectedIndex={0} loadingState="loaded" />);
    expect(screen.getByRole("option", { name: "Anna Lee" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Anton Ray" })).toBeTruthy();
  });

  it("inserts a mention with the chosen userId when a row is clicked", async () => {
    const editor = { insertInlineContent: vi.fn() };
    const onItemClick = (item: MentionItem): void => {
      if (item.kind === "person") insertMention(editor, item.userId);
    };
    const items = toMentionItems(users);
    render(<MentionList items={items} selectedIndex={0} loadingState="loaded" onItemClick={onItemClick} />);
    await userEvent.click(screen.getByRole("button", { name: "Anton Ray" }));
    expect(editor.insertInlineContent).toHaveBeenCalledTimes(1);
    expect(editor.insertInlineContent).toHaveBeenCalledWith([
      { type: "mention", props: { userId: ANTON } },
    ]);
  });

  it("says when nothing matches", () => {
    render(<MentionList items={[]} selectedIndex={undefined} loadingState="loaded" />);
    expect(screen.getByText("No results")).toBeTruthy();
  });
});

describe("page mentions", () => {
  const id = (n: number) => PageId.parse(`01950000-0000-7000-8000-00000000001${n}`);
  const pages = ["Roadmap", "Edge cases", "The edge", "Current edge"].map((title, n) => ({ id: id(n), title, icon: null }));

  it("lists title matches, prefix then recent first, without the open page", () => {
    const titles = (query: string): string[] =>
      toPageItems({ pages, query, recent: [id(2), id(0)], currentPageId: id(3) }).map((item) => item.title);
    expect(titles("edge")).toEqual(["Edge cases", "The edge"]);
    expect(titles("")).toEqual(["The edge", "Roadmap", "Edge cases"]);
  });

  const row = { type: "paragraph", content: [{ type: "pageMention", props: { pageId: id(0) } }] };
  it.each([
    { type: "paragraph", content: [], used: "updateBlock", args: ["b", row] },
    { type: "paragraph", content: [{}], used: "insertBlocks", args: [[row], "b", "after"] },
  ])("puts a page row into a $type with content $content via $used", ({ type, content, used, args }) => {
    const editor = {
      getTextCursorPosition: () => ({ block: { id: "b", type, content } }),
      updateBlock: vi.fn(),
      insertBlocks: vi.fn(),
      insertInlineContent: vi.fn(),
    };
    insertPageMention(editor, id(0), { asBlock: true });
    expect(editor[used as "updateBlock" | "insertBlocks"]).toHaveBeenCalledTimes(1);
    expect(editor[used as "updateBlock" | "insertBlocks"]).toHaveBeenCalledWith(...args);
    expect(editor.insertInlineContent).not.toHaveBeenCalled();
  });

  it("reads a page id only from this origin's and workspace's page URL", () => {
    const here = { origin: "http://x.test", slug: "ws" };
    for (const suffix of ["", "?v=x", "?peek=y", "#h"]) {
      expect(pageIdOfUrl(`http://x.test/u/0/w/ws/p/${id(1)}${suffix}`, here)).toBe(id(1));
    }
    for (const other of [`http://y.test/u/0/w/ws/p/${id(1)}`, `http://x.test/u/0/w/no/p/${id(1)}`, `see http://x.test/u/0/w/ws/p/${id(1)}`]) {
      expect(pageIdOfUrl(other, here)).toBeNull();
    }
  });
});
