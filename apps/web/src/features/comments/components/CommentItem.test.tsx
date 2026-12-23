// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../test/dom.ts";
import { type Comment, CommentId, ThreadId, UserId } from "@tn/core/contracts";
import { CommentItem } from "./CommentItem.tsx";

setupDom();

const AUTHOR = UserId.parse("01950000-0000-7000-8000-000000000001");
const THREAD = ThreadId.parse("01950000-0000-7000-8000-000000000a01");
const AT = "2026-12-09T11:00:00.000Z";

function comment(overrides: Partial<Comment>): Comment {
  return {
    id: CommentId.parse("01950000-0000-7000-8000-000000000a02"),
    threadId: THREAD,
    author: { kind: "user", id: AUTHOR, clientId: null },
    body: { v: 1, spans: [{ type: "text", text: "Hello" }] },
    createdAt: AT,
    editedAt: null,
    deletedAt: null,
    version: 1,
    ...overrides,
  };
}

function renderItem(value: Comment) {
  render(
    <CommentItem
      comment={value}
      nameOf={() => "Anna"}
      own={false}
      mentions={{ items: [], onQuery: vi.fn() }}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
    />,
  );
}

describe("CommentItem", () => {
  it("renders a javascript: link as plain text, never as an anchor", () => {
    const { container } = render(
      <CommentItem
        comment={comment({ body: { v: 1, spans: [{ type: "text", text: "click me", href: "javascript:alert(1)" }] } })}
        nameOf={() => "Anna"}
        own={false}
        mentions={{ items: [], onQuery: vi.fn() }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText("click me")).not.toBeNull();
    expect(container.querySelector("a")).toBeNull();
  });

  it("renders a safe https link as a no-opener link in a new tab", () => {
    const { container } = render(
      <CommentItem
        comment={comment({ body: { v: 1, spans: [{ type: "text", text: "doc", href: "https://example.com/doc" }] } })}
        nameOf={() => "Anna"}
        own={false}
        mentions={{ items: [], onQuery: vi.fn() }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toBe("https://example.com/doc");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link?.getAttribute("target")).toBe("_blank");
  });

  it("names the reader in a mention of them, not \"You\"", () => {
    const { container } = render(
      <CommentItem
        comment={comment({ body: { v: 1, spans: [{ type: "mention", userId: AUTHOR }] } })}
        nameOf={() => "You"}
        self={{ id: AUTHOR, name: "Ada" }}
        own={false}
        mentions={{ items: [], onQuery: vi.fn() }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(container.querySelector(".comment-mention--self")?.textContent).toBe("@Ada");
  });

  it("puts focus back on the menu button when editing is left with Escape", () => {
    render(
      <CommentItem
        comment={comment({})}
        nameOf={() => "Anna"}
        own
        mentions={{ items: [], onQuery: vi.fn() }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Comment actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Edit comment" }), { key: "Escape" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Comment actions" }));
  });

  it("shows a deleted comment as deleted and drops its text", () => {
    renderItem(comment({ body: null, deletedAt: AT }));
    expect(screen.getByText("Comment deleted")).not.toBeNull();
    expect(screen.queryByText("Hello")).toBeNull();
  });
});
