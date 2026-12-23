// @vitest-environment jsdom
import { createRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CommentId, ThreadId, UserId } from "@tn/core/contracts";
import { setupDom } from "../../../test/dom.ts";
import { CommentItem } from "./CommentItem.tsx";
import { CommentMenu, commentMenuItems, type CommentMenuContext } from "./CommentMenu.tsx";

setupDom();

const author: CommentMenuContext = { own: true, canModerate: false, readOnly: false, resolved: false };
const labels = (context: Partial<CommentMenuContext>, online = true) =>
  commentMenuItems({ ...author, ...context, online }).map((entry) => (entry.disabled ? `${entry.label} (off)` : entry.label));

describe("commentMenuItems", () => {
  it.each([
    ["the author", {}, ["Edit", "Copy link", "Resolve thread", "Delete"]],
    ["a member on someone else's", { own: false }, ["Copy link", "Resolve thread"]],
    ["an admin or owner on someone else's", { own: false, canModerate: true }, ["Copy link", "Resolve thread", "Delete"]],
    ["a trashed page", { readOnly: true, canModerate: true }, ["Copy link"]],
    ["a resolved thread", { own: false, resolved: true }, ["Copy link", "Reopen thread"]],
  ])("offers %s the right entries", (_who, context, expected) => {
    expect(labels(context)).toEqual(expected);
  });

  it("disables every write while offline, never Copy link", () => {
    expect(labels({}, false)).toEqual(["Edit (off)", "Copy link", "Resolve thread (off)", "Delete (off)"]);
  });
});

describe("CommentMenu", () => {
  it("runs the picked action and closes", () => {
    const resolve = vi.fn();
    render(<CommentMenu buttonRef={createRef()} context={author} actions={{ resolve }} />);
    fireEvent.click(screen.getByRole("button", { name: "Comment actions" }));
    expect(screen.queryByRole("menuitem", { name: "Edit" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Resolve thread" }));
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("is absent on a deleted comment", () => {
    const comment = {
      id: CommentId.parse("01950000-0000-7000-8000-000000000a02"),
      threadId: ThreadId.parse("01950000-0000-7000-8000-000000000a01"),
      author: { kind: "user" as const, id: UserId.parse("01950000-0000-7000-8000-000000000001"), clientId: null },
      body: null,
      createdAt: "2026-12-09T11:00:00.000Z",
      editedAt: null,
      deletedAt: "2026-12-09T11:00:00.000Z",
      version: 2,
    };
    render(<CommentItem comment={comment} nameOf={() => "Anna"} own mentions={{ items: [], onQuery: vi.fn() }} onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Comment actions" })).toBeNull();
  });
});
