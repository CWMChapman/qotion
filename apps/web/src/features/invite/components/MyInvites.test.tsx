// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../test/dom.ts";
import { accountActions } from "../../account/index.ts";
import { MyInvites } from "./MyInvites.tsx";
import { invitesStore } from "../useStore.ts";

setupDom();

const mocks = vi.hoisted(() => {
  const account = { current: { index: 0, user: { userId: "01950000-0000-7000-8000-000000000001" } } };
  const state: {
    items: { id: string; workspaceName: string; workspaceIcon: string | null; role: "member" | "admin"; inviterName: string | null; expiresAt: string }[];
    pendingIds: string[];
    error: string | null;
  } = { items: [], pendingIds: [], error: null };
  const actions = {
    setContext: vi.fn(),
    load: vi.fn(async () => undefined),
    accept: vi.fn(),
    decline: vi.fn(async () => undefined),
    clearError: vi.fn(),
  };
  return { account, state, actions };
});

vi.mock("../../account/index.ts", () => ({
  useAccountStore: (select: (s: typeof mocks.account) => unknown) => select(mocks.account),
  accountActions: { enterWorkspace: vi.fn(async () => undefined) },
}));

vi.mock("../useStore.ts", () => ({
  invitesStore: { actions: mocks.actions, getState: () => mocks.state },
  useInvitesStore: (select: (s: typeof mocks.state) => unknown) => select(mocks.state),
}));

const INVITE = {
  id: "01950000-0000-7000-8000-000000000050",
  workspaceName: "Design team",
  workspaceIcon: "🎨",
  role: "member" as const,
  inviterName: "Ada Lovelace",
  expiresAt: "2026-12-16T11:00:00.000Z",
};

describe("MyInvites", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.state.items = [INVITE];
    mocks.state.pendingIds = [];
    mocks.state.error = null;
    window.history.replaceState(null, "", "/u/0/w/design");
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("renders the invite and joins its workspace on Accept", async () => {
    mocks.actions.accept.mockResolvedValue({ workspaceId: "01950000-0000-7000-8000-000000000011", workspaceSlug: "design-team", alreadyMember: false });
    const onAccepted = vi.fn();
    render(<MyInvites onAccepted={onAccepted} />);

    expect(screen.getByText("Design team")).toBeTruthy();
    expect(screen.getByText(/Invited by Ada Lovelace/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));

    await waitFor(() => expect(mocks.actions.accept).toHaveBeenCalledWith(INVITE.id));
    await waitFor(() => expect(accountActions.enterWorkspace).toHaveBeenCalledWith(0, "design-team"));
    expect(window.location.pathname).toBe("/u/0/w/design-team");
    expect(onAccepted).toHaveBeenCalled();
  });

  it("declines the invitation", async () => {
    render(<MyInvites />);
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(mocks.actions.decline).toHaveBeenCalledWith(INVITE.id));
  });

  it("shows an error with Dismiss when an invite can no longer be acted on", async () => {
    mocks.actions.accept.mockRejectedValue(new Error("This invitation is no longer valid."));
    render(<MyInvites />);
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This invitation is no longer valid.");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mocks.actions.clearError).toHaveBeenCalled();
  });

  it("renders nothing when there are no invitations and no error", () => {
    mocks.state.items = [];
    const { container } = render(<MyInvites />);
    expect(container.firstChild).toBeNull();
    expect(invitesStore.actions.load).toHaveBeenCalled();
  });
});
