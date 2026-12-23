// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConsentId, type McpConnection, WorkspaceId } from "@tn/core/contracts";
import { setupDom } from "../../../test/dom.ts";
import { EditConnectionDialog } from "./EditConnectionDialog.tsx";

setupDom();

const CONSENT = ConsentId.parse("01950000-0000-7000-8000-0000000000c1");

const mocks = vi.hoisted(() => {
  const workspaces = [
    { id: "01950000-0000-7000-8000-000000000010", slug: "design", name: "Design", icon: null, kind: "shared", role: "owner" },
    { id: "01950000-0000-7000-8000-000000000011", slug: "ops", name: "Ops", icon: null, kind: "shared", role: "member" },
    { id: "01950000-0000-7000-8000-000000000012", slug: "ada", name: "Personal workspace", icon: null, kind: "personal", role: "owner" },
  ];
  const state: { pendingIds: string[]; workspaces: typeof workspaces } = { pendingIds: [], workspaces };
  const actions = { updateConnection: vi.fn(async () => undefined) };
  return { state, actions };
});

vi.mock("../../account/index.ts", () => ({
  useAccountStore: (select: (s: typeof mocks.state) => unknown) => select(mocks.state),
}));

vi.mock("./store.ts", () => ({ connectionsStore: { actions: mocks.actions } }));

vi.mock("./useStore.ts", () => ({
  useConnectionsStore: (select: (s: { pendingIds: string[] }) => unknown) => select({ pendingIds: mocks.state.pendingIds }),
}));

function connection(workspaceIds: readonly string[]): McpConnection {
  return {
    consentId: CONSENT,
    clientId: "dyn_client",
    clientName: "Claude",
    workspaces: workspaceIds.map((id) => ({
      id: WorkspaceId.parse(id),
      name: mocks.state.workspaces.find((w) => w.id === id)?.name ?? "Workspace",
    })),
    createdAt: "2026-12-09T10:00:00.000Z",
  };
}

describe("EditConnectionDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.state.pendingIds = [];
    mocks.state.workspaces = [
      { id: "01950000-0000-7000-8000-000000000010", slug: "design", name: "Design", icon: null, kind: "shared", role: "owner" },
      { id: "01950000-0000-7000-8000-000000000011", slug: "ops", name: "Ops", icon: null, kind: "shared", role: "member" },
      { id: "01950000-0000-7000-8000-000000000012", slug: "ada", name: "Personal workspace", icon: null, kind: "personal", role: "owner" },
    ];
  });

  it("lists every shared and personal workspace, ticking the connection's own", () => {
    render(<EditConnectionDialog connection={connection(["01950000-0000-7000-8000-000000000010"])} onClose={vi.fn()} />);
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Design" }).checked).toBe(true);
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Ops" }).checked).toBe(false);
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /Personal workspace/ }).checked).toBe(false);
  });

  it("keeps at least one workspace ticked before saving", () => {
    render(<EditConnectionDialog connection={connection(["01950000-0000-7000-8000-000000000010"])} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Design" }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true);
    expect(screen.getByText("Choose at least one workspace.")).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: /Personal workspace/ }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(false);
  });

  it("saves the new workspace set and closes", async () => {
    const onClose = vi.fn();
    render(<EditConnectionDialog connection={connection(["01950000-0000-7000-8000-000000000010"])} onClose={onClose} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Design" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Ops" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(mocks.actions.updateConnection).toHaveBeenCalledWith(CONSENT, [
        WorkspaceId.parse("01950000-0000-7000-8000-000000000011"),
      ]),
    );
    expect(onClose).toHaveBeenCalled();
  });

  it("shows the server's refusal and keeps the dialog open", async () => {
    mocks.actions.updateConnection.mockRejectedValueOnce(new Error("You are not a member of that workspace."));
    const onClose = vi.fn();
    render(<EditConnectionDialog connection={connection(["01950000-0000-7000-8000-000000000010"])} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("You are not a member of that workspace.");
    expect(onClose).not.toHaveBeenCalled();
  });
});
