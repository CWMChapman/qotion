// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { UserId, WorkspaceId } from "@tn/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { writeCachedLastWorkspace } from "./lastWorkspaceCache.ts";
import { RootRedirect } from "./RootRedirect.tsx";
import { accountStore } from "./store.ts";

setupDom();

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("RootRedirect", () => {
  it("navigates to the current account index instead of hard-coded /u/0", () => {
    window.history.replaceState(null, "", "/");
    const acc1 = {
      index: 1,
      userId: UserId.parse("01950000-0000-7000-8000-000000000002"),
      email: "b@example.com",
      name: "B",
      image: null,
    };
    vi.spyOn(accountStore, "getState").mockReturnValue({
      ...accountStore.getState(),
      status: "ready",
      accounts: [acc1],
      current: { index: 1, user: acc1 },
      workspaces: [
        {
          id: WorkspaceId.parse("01950000-0000-7000-8000-000000000010"),
          slug: "personal-b",
          name: "Personal",
          icon: null,
          kind: "personal",
          role: "owner",
        },
      ],
    });

    render(<RootRedirect />);
    expect(window.location.pathname).toBe("/u/1/w/personal-b");
  });

  it("redirects to lastWorkspaceId on /u/<n>/... and falls back to localStorage or personal", () => {
    window.history.replaceState(null, "", "/");
    const userId = UserId.parse("01950000-0000-7000-8000-000000000002");
    const wsPersonal = WorkspaceId.parse("01950000-0000-7000-8000-000000000010");
    const wsShared = WorkspaceId.parse("01950000-0000-7000-8000-000000000011");
    const acc1 = { index: 1, userId, email: "b@example.com", name: "B", image: null };
    const workspaces = [
      { id: wsPersonal, slug: "personal-b", name: "Personal", icon: null, kind: "personal" as const, role: "owner" as const },
      { id: wsShared, slug: "acme", name: "Acme", icon: null, kind: "shared" as const, role: "member" as const },
    ];

    vi.spyOn(accountStore, "getState").mockReturnValue({
      ...accountStore.getState(),
      status: "ready",
      accounts: [acc1],
      current: { index: 1, user: acc1 },
      workspaces,
      lastWorkspaceId: wsShared,
    });
    const { unmount } = render(<RootRedirect />);
    expect(window.location.pathname).toBe("/u/1/w/acme");
    unmount();

    // Offline / null server value falls back to cached localStorage value
    window.history.replaceState(null, "", "/");
    writeCachedLastWorkspace(userId, wsShared, false);
    vi.spyOn(accountStore, "getState").mockReturnValue({
      ...accountStore.getState(),
      status: "ready",
      accounts: [acc1],
      current: { index: 1, user: acc1 },
      workspaces,
      lastWorkspaceId: null,
    });
    const { unmount: unmount2 } = render(<RootRedirect />);
    expect(window.location.pathname).toBe("/u/1/w/acme");
    unmount2();

    // Guards current === null (e.g. error state) without crashing
    window.history.replaceState(null, "", "/");
    vi.spyOn(accountStore, "getState").mockReturnValue({
      ...accountStore.getState(),
      status: "error",
      accounts: [acc1],
      current: null,
      workspaces,
      lastWorkspaceId: null,
    });
    render(<RootRedirect />);
    expect(window.location.pathname).toBe("/");
  });
});
