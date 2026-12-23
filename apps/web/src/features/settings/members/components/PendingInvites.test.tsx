// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Invitation } from "@tn/core/contracts";
import { copyText } from "../../../../common/clipboard/copyText.ts";
import { setupDom } from "../../../../test/dom.ts";
import { PendingInvites } from "./PendingInvites.tsx";

vi.mock("../../../../common/clipboard/copyText.ts", () => ({ copyText: vi.fn() }));

setupDom();

const invitation: Invitation = {
  id: "01950000-0000-7000-8000-000000000020" as Invitation["id"],
  workspaceId: "01950000-0000-7000-8000-000000000010" as Invitation["workspaceId"],
  invitedBy: null,
  status: "pending",
  email: "bo@example.com",
  role: "member",
  mode: "strict",
  teamIds: [],
  expiresAt: "2026-12-20T11:00:00.000Z" as Invitation["expiresAt"],
  createdAt: "2026-12-09T11:00:00.000Z" as Invitation["createdAt"],
};

describe("PendingInvites copy link", () => {
  it("shows the link when the copy is refused, then copies it from the next click", async () => {
    vi.mocked(copyText).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const onGetLink = vi.fn(async () => "http://app.test/invite/tok");
    render(<PendingInvites invitations={[invitation]} pendingInvites={[]} onGetLink={onGetLink} onRevoke={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    const field = await screen.findByRole("textbox", { name: "Invite link" });
    expect((field as HTMLInputElement).value).toBe("http://app.test/invite/tok");

    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy());
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(onGetLink).toHaveBeenCalledTimes(1);
  });
});
