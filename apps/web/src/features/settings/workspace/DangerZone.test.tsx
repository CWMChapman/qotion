// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../test/dom.ts";
import { workspaceApi } from "./api.ts";
import { DangerZone } from "./DangerZone.tsx";
import { afterWorkspaceLost } from "./workspaceLost.ts";

setupDom();

const USER = "01950000-0000-7000-8000-000000000001";
const WS = "01950000-0000-7000-8000-000000000010";

const mocks = vi.hoisted(() => {
  const account = {
    workspace: { workspace: { id: "01950000-0000-7000-8000-000000000010", name: "Design", kind: "shared", role: "owner" } },
  };
  const members: { userId: string; role: string }[] = [{ userId: "01950000-0000-7000-8000-000000000001", role: "owner" }];
  return { account, members, online: true };
});

vi.mock("../../account/index.ts", () => ({
  useAccount: () => ({
    accountIndex: 0,
    userId: USER,
    workspace: { id: WS, slug: "design", name: "Design" },
  }),
  useAccountStore: (select: (s: typeof mocks.account) => unknown) => select(mocks.account),
  accountActions: { workspaceLost: vi.fn() },
}));

vi.mock("../../offline/index.ts", () => ({
  useOfflineStore: (select: (s: { online: boolean }) => unknown) => select({ online: mocks.online }),
}));

vi.mock("../members/store.ts", () => ({
  membersStore: { actions: { setContext: vi.fn(), load: vi.fn(async () => undefined) } },
}));

vi.mock("../members/useStore.ts", () => ({
  useMembersStore: (select: (s: { members: typeof mocks.members }) => unknown) => select({ members: mocks.members }),
}));

vi.mock("./api.ts", () => ({
  workspaceApi: { deleteWorkspace: vi.fn(async () => undefined), leaveWorkspace: vi.fn(async () => undefined) },
}));

vi.mock("./workspaceLost.ts", () => ({ afterWorkspaceLost: vi.fn() }));

function reset(): void {
  mocks.account.workspace.workspace.kind = "shared";
  mocks.account.workspace.workspace.role = "owner";
  mocks.members = [{ userId: USER, role: "owner" }];
  mocks.online = true;
}

describe("DangerZone", () => {
  beforeEach(() => {
    reset();
    vi.clearAllMocks();
  });

  it("personal workspaces show neither action", () => {
    mocks.account.workspace.workspace.kind = "personal";
    render(<DangerZone />);
    expect(screen.queryByText("Danger zone")).toBeNull();
    expect(screen.queryByRole("button", { name: "Leave workspace" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete workspace" })).toBeNull();
  });

  it("a non-owner sees only Leave", () => {
    mocks.account.workspace.workspace.role = "member";
    render(<DangerZone />);
    expect(screen.getByRole("button", { name: "Leave workspace" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete workspace" })).toBeNull();
  });

  it("locks Leave for the sole owner and unlocks it with a second owner", () => {
    const view = render(<DangerZone />);
    const leave = screen.getByRole<HTMLButtonElement>("button", { name: "Leave workspace" });
    expect(leave.disabled).toBe(true);
    expect(leave.getAttribute("title")).toBe("Make someone else an owner first");
    expect(screen.getByText("You're the only owner. Make someone else an owner first.")).toBeTruthy();
    view.unmount();

    mocks.members = [
      { userId: USER, role: "owner" },
      { userId: "01950000-0000-7000-8000-000000000002", role: "owner" },
    ];
    render(<DangerZone />);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Leave workspace" }).disabled).toBe(false);
    expect(screen.queryByText("You're the only owner. Make someone else an owner first.")).toBeNull();
  });

  it("disables both actions while offline", () => {
    mocks.online = false;
    render(<DangerZone />);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Leave workspace" }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Delete workspace" }).disabled).toBe(true);
  });

  it("enables Delete only when the typed name matches the workspace", async () => {
    render(<DangerZone />);
    fireEvent.click(screen.getByRole("button", { name: "Delete workspace" }));
    const dialog = screen.getByRole("dialog");
    const confirm = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Delete workspace" });
    expect(confirm.disabled).toBe(true);

    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Desig" } });
    expect(confirm.disabled).toBe(true);

    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Design" } });
    expect(confirm.disabled).toBe(false);

    fireEvent.click(confirm);
    expect(workspaceApi.deleteWorkspace).toHaveBeenCalledWith(
      { account: 0, userId: USER, workspaceId: WS },
      { confirmName: "Design" },
    );
    await vi.waitFor(() => expect(afterWorkspaceLost).toHaveBeenCalledWith(USER, WS));
  });

  it("keeps the delete dialog open with the error when the delete fails", async () => {
    vi.mocked(workspaceApi.deleteWorkspace).mockRejectedValueOnce(new Error("Server unreachable"));
    render(<DangerZone />);
    fireEvent.click(screen.getByRole("button", { name: "Delete workspace" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Design" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete workspace" }));
    const alert = await vi.waitFor(() => within(screen.getByRole("dialog")).getByRole("alert"));
    expect(alert.textContent).toBe("Server unreachable");
    expect(afterWorkspaceLost).not.toHaveBeenCalled();
  });

  it("leaves after confirming", async () => {
    mocks.members = [
      { userId: USER, role: "owner" },
      { userId: "01950000-0000-7000-8000-000000000002", role: "owner" },
    ];
    render(<DangerZone />);
    fireEvent.click(screen.getByRole("button", { name: "Leave workspace" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Leave" }));
    await vi.waitFor(() =>
      expect(workspaceApi.leaveWorkspace).toHaveBeenCalledWith({ account: 0, userId: USER, workspaceId: WS }),
    );
    expect(afterWorkspaceLost).toHaveBeenCalledWith(USER, WS);
  });
});
