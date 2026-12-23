// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { OFFLINE_NOT_CACHED } from "../../common/offline/errors.ts";
import { setupDom } from "../../test/dom.ts";
import { CreateTokenDialog } from "./api-tokens/components/CreateTokenDialog.tsx";
import { OfflineNotice } from "./OfflineNotice.tsx";
import { TeamsTab } from "./teams/TeamsTab.tsx";

setupDom();

vi.mock("../account/index.ts", () => ({
  useAccount: () => ({ accountIndex: 0, userId: "u", workspace: { id: "w", slug: "ada", name: "Ada" } }),
}));

vi.mock("./teams/useStore.ts", () => ({
  useTeamsStore: (select: (s: unknown) => unknown) =>
    select({
      teams: [{ id: "t", name: "Design", icon: null, visibility: "open", kind: "team", isDefault: false, myRole: null }],
      workspaceMembers: [],
      myWorkspaceRole: "member",
      selectedTeamId: null,
      membersByTeam: {},
      requestsByTeam: {},
      loading: false,
      detailsLoading: false,
      error: OFFLINE_NOT_CACHED,
    }),
}));

vi.mock("./teams/store.ts", () => ({
  canManageTeam: () => false,
  teamsActions: { setContext: vi.fn(), load: vi.fn(async () => undefined), reset: vi.fn(), clearError: vi.fn() },
}));

describe("settings offline and dialog guards", () => {
  it("keeps the cached teamspace list when only a team's details are unavailable offline", () => {
    render(<TeamsTab />);
    expect(screen.getByText("Design")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeTruthy();
    expect(screen.queryByText("Connect to the internet to see this")).toBeNull();
  });

  it("reloads when the connection returns", () => {
    const onRetry = vi.fn();
    render(<OfflineNotice onRetry={onRetry} />);
    window.dispatchEvent(new Event("online"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("does not close the token dialog while creating or on a backdrop click over the secret", async () => {
    let finish: (token: string) => void = () => undefined;
    const onCreate = vi.fn(
      () => new Promise<never>((resolve) => (finish = (token) => resolve({ token } as never))),
    );
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<CreateTokenDialog onCreate={onCreate} onClose={onClose} />);
    await user.type(screen.getByLabelText("Name"), "ci");
    await user.click(screen.getByRole("button", { name: "Create token" }));
    await user.keyboard("{Escape}");
    fireEvent.mouseDown(screen.getByRole("dialog"));
    expect(onClose).not.toHaveBeenCalled();

    finish("secret-1");
    await waitFor(() => expect(screen.getByText("secret-1")).toBeTruthy());
    fireEvent.mouseDown(screen.getByRole("dialog"));
    expect(onClose).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
