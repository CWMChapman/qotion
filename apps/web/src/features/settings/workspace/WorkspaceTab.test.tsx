// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { WorkspaceId } from "@tn/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OFFLINE_NOT_CACHED, OfflineError } from "../../../common/offline/errors.ts";
import { setupDom } from "../../../test/dom.ts";
import { workspaceApi } from "./api.ts";
import { WorkspaceTab } from "./WorkspaceTab.tsx";

const store = vi.hoisted(() => ({
  state: { workspace: null as { workspace: { name: string; icon: string | null } } | null },
}));

vi.mock("../../account/index.ts", () => {
  const active = {
    accountIndex: 0,
    userId: "01950000-0000-7000-8000-000000000001",
    workspace: { id: "01950000-0000-7000-8000-000000000010", slug: "x", name: "Design" },
  };
  return { useAccount: () => active, useAccountStore: (select: (s: typeof store.state) => unknown) => select(store.state), accountActions: { patchWorkspace: () => undefined } };
});

setupDom();

describe("WorkspaceTab", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    store.state.workspace = null;
    window.dispatchEvent(new Event("online"));
  });

  it("an uncached load while offline shows the offline notice with Retry", async () => {
    vi.spyOn(workspaceApi, "getWorkspace").mockRejectedValue(new OfflineError(OFFLINE_NOT_CACHED));
    render(<WorkspaceTab />);
    expect(await screen.findByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a read-only member sees no offline save warning", async () => {
    vi.spyOn(workspaceApi, "getWorkspace").mockResolvedValue({
      id: WorkspaceId.parse("01950000-0000-7000-8000-000000000010"),
      slug: "x",
      name: "Design",
      icon: null,
      kind: "shared",
      role: "member",
    });
    window.dispatchEvent(new Event("offline"));
    render(<WorkspaceTab />);
    expect(await screen.findByText(/Only owners and admins/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    { typed: null, shown: "Other" },
    { typed: "Mine", shown: "Mine" },
  ])("a rename elsewhere shows $shown when the typed name is $typed", async ({ typed, shown }) => {
    vi.spyOn(workspaceApi, "getWorkspace").mockResolvedValue({
      id: WorkspaceId.parse("01950000-0000-7000-8000-000000000010"),
      slug: "x",
      name: "Design",
      icon: null,
      kind: "shared",
      role: "owner",
    });
    store.state.workspace = { workspace: { name: "Design", icon: null } };
    const view = render(<WorkspaceTab />);
    const input = await screen.findByDisplayValue("Design");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull(); // shown only when dirty
    if (typed !== null) fireEvent.change(input, { target: { value: typed } });
    store.state.workspace = { workspace: { name: "Other", icon: null } };
    view.rerender(<WorkspaceTab />);
    await waitFor(() => expect((input as HTMLInputElement).value).toBe(shown));
  });

  it("an icon-only save does not send the stale name", async () => {
    const ws = {
      id: WorkspaceId.parse("01950000-0000-7000-8000-000000000010"),
      slug: "x",
      name: "Design",
      icon: "🎨",
      kind: "shared" as const,
      role: "owner" as const,
    };
    vi.spyOn(workspaceApi, "getWorkspace").mockResolvedValue(ws);
    const update = vi.spyOn(workspaceApi, "updateWorkspace").mockResolvedValue({ ...ws, name: "Renamed", icon: null });
    render(<WorkspaceTab />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    const save = screen.getByRole("button", { name: "Save" });
    save.focus();
    fireEvent.click(save);
    await waitFor(() => expect(update).toHaveBeenCalledWith(expect.anything(), { icon: null }));
    const input = await screen.findByDisplayValue("Renamed");
    await waitFor(() => expect(document.activeElement).toBe(input));
  });
});
