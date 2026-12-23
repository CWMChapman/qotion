// @vitest-environment jsdom
import { InvitationId, TeamId, WorkspaceId, type TeamListItem } from "@tn/core/contracts";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { InviteDialog } from "./InviteDialog.tsx";

setupDom();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const WS_ID = WorkspaceId.parse("01950000-0000-7000-8000-000000000010");
const INV_ID = InvitationId.parse("01950000-0000-7000-8000-000000000050");
const TEAM_OPEN = TeamId.parse("01950000-0000-7000-8000-000000000020");
const TEAM_CLOSED = TeamId.parse("01950000-0000-7000-8000-000000000021");

const TEAMS: readonly TeamListItem[] = [
  { id: TEAM_OPEN, name: "General", icon: null, visibility: "open", kind: "team", memberCount: 2, myRole: "owner", requested: false },
  { id: TEAM_CLOSED, name: "Design", icon: null, visibility: "closed", kind: "team", memberCount: 1, myRole: "owner", requested: false },
];

describe("InviteDialog", () => {
  it("admin sees only admin/member, no email locks role to member, and open teams are pre-ticked", () => {
    render(<InviteDialog actorRole="admin" teams={TEAMS} onInvite={vi.fn()} onClose={vi.fn()} />);

    const roleSelect = screen.getByLabelText("Role");
    expect((roleSelect as HTMLSelectElement).disabled).toBe(true);
    expect((roleSelect as HTMLSelectElement).value).toBe("member");

    const options = Array.from((roleSelect as HTMLSelectElement).options).map((o) => o.value);
    expect(options).toEqual(["admin", "member"]);

    expect((screen.getByLabelText("General") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("Design") as HTMLInputElement).checked).toBe(false);
  });

  it("typing an email turns strict on and strict disables submit until email is valid", () => {
    render(<InviteDialog actorRole="admin" teams={TEAMS} onInvite={vi.fn()} onClose={vi.fn()} />);

    const strictCheckbox = screen.getByLabelText("Only this email can join") as HTMLInputElement;
    const submitBtn = screen.getByRole("button", { name: "Create invite" }) as HTMLButtonElement;
    const emailInput = screen.getByLabelText("Email (optional)");
    const roleSelect = screen.getByLabelText("Role") as HTMLSelectElement;

    expect(strictCheckbox.checked).toBe(false);
    expect(submitBtn.disabled).toBe(false);

    fireEvent.change(emailInput, { target: { value: "not-an-email" } });
    expect(strictCheckbox.checked).toBe(true);
    expect(roleSelect.disabled).toBe(false);
    expect(submitBtn.disabled).toBe(true);

    fireEvent.change(emailInput, { target: { value: "grace@example.com" } });
    expect(submitBtn.disabled).toBe(false);
  });

  it("shows daily-limit notice and invite link when emailSent is false", async () => {
    const onInvite = vi.fn(async () => ({
      invitation: {
        id: INV_ID,
        workspaceId: WS_ID,
        email: "grace@example.com",
        role: "member" as const,
        mode: "strict" as const,
        teamIds: [TEAM_OPEN],
        invitedBy: null,
        createdAt: "2026-12-09T11:00:00.000Z",
        expiresAt: "2026-12-16T11:00:00.000Z",
        status: "pending" as const,
      },
      link: "http://localhost:4349/invite/abc123token4567890123",
      emailSent: false,
    }));

    render(<InviteDialog actorRole="owner" teams={TEAMS} onInvite={onInvite} onClose={vi.fn()} />);

    fireEvent.change(screen.getByLabelText("Email (optional)"), { target: { value: "grace@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Create invite" }));

    await waitFor(() => {
      expect(screen.getByTestId("invite-link")).toBeTruthy();
    });

    expect((screen.getByTestId("invite-link") as HTMLInputElement).value).toBe(
      "http://localhost:4349/invite/abc123token4567890123",
    );
    expect(screen.getByRole("status").textContent).toContain(
      "Email not sent (daily limit for this address) — copy the link instead",
    );
  });

  it("disables Cancel while the invite is being created", () => {
    const onClose = vi.fn();
    render(<InviteDialog actorRole="owner" teams={TEAMS} onInvite={() => new Promise<never>(() => {})} onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: "Create invite" }));
    const cancel = screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement;
    expect(cancel.disabled).toBe(true);
    fireEvent.click(cancel);
    expect(onClose).not.toHaveBeenCalled();
  });
});
