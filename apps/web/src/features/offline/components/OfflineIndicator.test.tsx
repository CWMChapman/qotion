// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { UserId, WorkspaceId } from "@tn/core/contracts";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  addFailed,
  noteOverwrote,
  setDocPending,
  setOutboxCount,
} from "../../../common/offline/pending.ts";
import { reportUnreachable, resetConnectivity } from "../../../common/offline/connectivity.ts";
import { setupDom } from "../../../test/dom.ts";
import { OfflineIndicator } from "./OfflineIndicator.tsx";

// A signed-in account and loaded workspace (the ids below): failed items are only shown inside that scope.
vi.mock("../../account/index.ts", () => {
  const state = {
    current: { user: { userId: "01950000-0000-7000-8000-000000000001" } },
    workspace: { workspace: { id: "01950000-0000-7000-8000-000000000010" } },
  };
  return { useAccountStore: (select: (s: typeof state) => unknown) => select(state) };
});

setupDom();

const USER = UserId.parse("01950000-0000-7000-8000-000000000001");
const WS = WorkspaceId.parse("01950000-0000-7000-8000-000000000010");

function setNavigatorOnline(online: boolean): void {
  Object.defineProperty(window.navigator, "onLine", { value: online, configurable: true });
  window.dispatchEvent(new Event(online ? "online" : "offline"));
}

describe("OfflineIndicator", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is hidden when online with 0 pending and no notices", () => {
    setNavigatorOnline(true);
    setOutboxCount(USER, 0);
    const { container } = render(<OfflineIndicator />);
    expect(container.firstChild).toBeNull();
  });

  it("shows Offline · 2 pending at once, then Syncing 1… only after the 15 s quiet window", () => {
    vi.useFakeTimers();
    setNavigatorOnline(false);
    setOutboxCount(USER, 2);
    render(<OfflineIndicator />);
    expect(screen.getByRole("status").textContent).toBe("Offline · 2 pending");

    act(() => {
      setNavigatorOnline(true);
      setOutboxCount(USER, 1);
    });
    // Typing/pending stays quiet until the window passes.
    expect(screen.queryByRole("status")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    expect(screen.getByRole("status").textContent).toBe("Syncing 1…");

    act(() => {
      setOutboxCount(USER, 0);
    });
  });

  it("toggles Syncing 1… after a doc stays pending for 15 s and clears without throwing", () => {
    vi.useFakeTimers();
    setNavigatorOnline(true);
    setOutboxCount(USER, 0);
    setDocPending(USER, "p1", false);
    const { container } = render(<OfflineIndicator />);
    expect(container.firstChild).toBeNull();

    act(() => {
      setDocPending(USER, "p1", true);
    });
    expect(screen.queryByRole("status")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    expect(screen.getByRole("status").textContent).toBe("Syncing 1…");

    act(() => {
      setDocPending(USER, "p1", false);
    });
    expect(container.firstChild).toBeNull();
  });

  it("says the server cannot be reached while the browser is online", () => {
    setNavigatorOnline(true);
    setOutboxCount(USER, 0);
    render(<OfflineIndicator />);
    act(() => {
      for (let i = 0; i < 3; i++) reportUnreachable("http");
    });
    const pill = screen.getByText("Can't reach the server · Reconnecting…");
    expect(pill.className).toContain("offline-indicator__pill--unreachable");
    act(() => resetConnectivity());
  });

  it("shows failed items and overwrite notice in popover", () => {
    setNavigatorOnline(true);
    setOutboxCount(USER, 0);
    addFailed({
      v: 1,
      workspaceId: WS,
      kind: "database.patchRow",
      path: `/api/v1/workspaces/${WS}/rows/r1`,
      code: "NOT_FOUND",
      at: "2026-12-09T12:00:00.000Z",
    });
    noteOverwrote();

    render(<OfflineIndicator />);
    const button = screen.getByRole("button", { name: "Couldn't sync (1)" });
    fireEvent.click(button);

    expect(screen.getByText("Couldn't sync")).toBeTruthy();
    expect(screen.getByText("Change to “a row”")).toBeTruthy();
    expect(screen.getByText("it was deleted or moved to Trash")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Discard" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/database\.patchRow|NOT_FOUND/);
    expect(screen.getByText("An offline edit replaced a newer change")).toBeTruthy();
  });

  it("keeps focus inside the popover when a resolved line unmounts", async () => {
    vi.useRealTimers();
    setNavigatorOnline(true);
    setOutboxCount(USER, 0);
    for (const id of ["k1", "k2"]) {
      addFailed({
        v: 1,
        userId: USER,
        workspaceId: WS,
        clientMutationId: id,
        kind: "database.patchRow",
        path: `/api/v1/workspaces/${WS}/rows/${id}`,
        code: "NOT_FOUND",
        at: "2026-12-09T12:00:00.000Z",
      });
    }
    render(<OfflineIndicator />);
    fireEvent.click(screen.getByRole("button", { name: /Couldn't sync \(/ }));
    const buttons = screen.getAllByRole("button", { name: "Discard" });
    const first = buttons[0] as HTMLElement;
    const second = buttons[1] as HTMLElement;
    first.focus();
    fireEvent.click(first);
    expect(document.activeElement).toBe(second);
    await vi.waitFor(() => expect(first.isConnected).toBe(false));
    expect(document.activeElement).toBe(second);
  });
});
