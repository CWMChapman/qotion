// @vitest-environment jsdom
import { NotificationId, type NotificationItem, PageId, TeamId, ThreadId, CommentId } from "@tn/core/contracts";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../test/dom.ts";
import { InboxList } from "./InboxList.tsx";
import { buildNotificationTarget } from "./InboxPanel.tsx";

setupDom();

const BASE: NotificationItem = {
  id: NotificationId.parse("01950000-0000-7000-8000-000000000c01"),
  type: "team_join_request",
  createdAt: "2026-12-09T11:00:00.000Z",
  readAt: null,
  workspaceSlug: "acme",
  actor: null,
  page: null,
  team: { id: TeamId.parse("01950000-0000-7000-8000-000000000020"), name: "Design", role: null },
  blockId: null,
  threadId: null,
  commentId: null,
  excerpt: null,
  statusChange: null,
};

describe("InboxList", () => {
  it("shows a team notice with its team, and targets Settings → Teamspaces", () => {
    render(<InboxList visible={[BASE]} onSelect={vi.fn()} />);
    expect(screen.getByRole("listitem").textContent).toContain("Someone asked to join Design");
    // A list owns nothing but its items: both buttons of a row sit inside the one item.
    const row = screen.getByRole("listitem");
    expect(row.contains(screen.getByRole("button", { name: "Archive notification" }))).toBe(true);
    expect(Array.from(screen.getByRole("list").children)).toEqual([row]);
    expect(buildNotificationTarget(0, BASE)).toBe(`/u/0/w/acme/settings/teams?team=${BASE.team?.id}`);
  });

  it("links a comment item to its thread, comment and block", () => {
    const page = { id: PageId.parse("01950000-0000-7000-8000-000000000030"), title: "Roadmap" };
    const threadId = ThreadId.parse("01950000-0000-7000-8000-000000000a01");
    const commentId = CommentId.parse("01950000-0000-7000-8000-000000000a02");
    expect(buildNotificationTarget(0, { ...BASE, type: "comment", page, threadId, commentId, blockId: "b1" })).toBe(
      `/u/0/w/acme/p/${page.id}?thread=${threadId}&comment=${commentId}#block-b1`,
    );
  });

  it("describes an invite notice with the invitee's name and email", () => {
    const invite = { name: "Ada Lovelace", email: "ada@example.test" };
    const accepted: NotificationItem = { ...BASE, type: "invite_accepted", team: null, invite };
    render(<InboxList visible={[accepted]} onSelect={vi.fn()} />);
    const row = screen.getByRole("listitem");
    expect(row.textContent).toContain("Ada Lovelace accepted your invitation");
    expect(row.textContent).toContain("ada@example.test");

    const declined: NotificationItem = { ...BASE, type: "invite_declined", team: null, invite };
    render(<InboxList visible={[declined]} onSelect={vi.fn()} />);
    expect(screen.getAllByRole("listitem")[1]?.textContent).toContain("Ada Lovelace declined your invitation");
  });
});
