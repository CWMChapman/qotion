// @vitest-environment jsdom
import { UserId, WorkspaceId, type WorkspaceSummary } from "@tn/core/contracts";
import { afterEach, describe, expect, it } from "vitest";
import {
  chooseLandingSlug,
  clearCachedLastWorkspace,
  lastWorkspaceKey,
  readCachedLastWorkspace,
  writeCachedLastWorkspace,
} from "./lastWorkspaceCache.ts";

const USER_1 = UserId.parse("01950000-0000-7000-8000-000000000001");
const WS_PERSONAL = WorkspaceId.parse("01950000-0000-7000-8000-000000000010");
const WS_SHARED = WorkspaceId.parse("01950000-0000-7000-8000-000000000011");
const WS_OTHER = WorkspaceId.parse("01950000-0000-7000-8000-000000000012");

const WORKSPACES: readonly WorkspaceSummary[] = [
  { id: WS_PERSONAL, slug: "ada", name: "Ada", icon: null, kind: "personal", role: "owner" },
  { id: WS_SHARED, slug: "acme", name: "Acme", icon: null, kind: "shared", role: "member" },
];

afterEach(() => {
  localStorage.clear();
});

describe("lastWorkspaceCache", () => {
  it("round-trips valid entries and discards corrupt localStorage data", () => {
    writeCachedLastWorkspace(USER_1, WS_SHARED, true);
    expect(readCachedLastWorkspace(USER_1)).toEqual({ v: 1, workspaceId: WS_SHARED, pending: true });

    localStorage.setItem(lastWorkspaceKey(USER_1), "{bad-json");
    expect(readCachedLastWorkspace(USER_1)).toBeNull();

    localStorage.setItem(lastWorkspaceKey(USER_1), JSON.stringify({ v: 99, workspaceId: WS_SHARED }));
    expect(readCachedLastWorkspace(USER_1)).toBeNull();
    expect(localStorage.getItem(lastWorkspaceKey(USER_1))).toBeNull();

    writeCachedLastWorkspace(USER_1, WS_SHARED, false);
    clearCachedLastWorkspace(USER_1);
    expect(readCachedLastWorkspace(USER_1)).toBeNull();
  });

  it("chooseLandingSlug prefers pending local, then server, then cached, then personal", () => {
    // Pending local switch wins over stale server/read-cache value
    expect(
      chooseLandingSlug({
        workspaces: WORKSPACES,
        serverLastWorkspaceId: WS_PERSONAL,
        cached: { v: 1, workspaceId: WS_SHARED, pending: true },
      }),
    ).toBe("acme");

    // Non-pending server value wins over non-pending local cache
    expect(
      chooseLandingSlug({
        workspaces: WORKSPACES,
        serverLastWorkspaceId: WS_SHARED,
        cached: { v: 1, workspaceId: WS_PERSONAL, pending: false },
      }),
    ).toBe("acme");

    // Falls back to local cache when server value is null
    expect(
      chooseLandingSlug({
        workspaces: WORKSPACES,
        serverLastWorkspaceId: null,
        cached: { v: 1, workspaceId: WS_SHARED, pending: false },
      }),
    ).toBe("acme");

    // Falls back to personal when neither server nor cached workspace is a member workspace
    expect(
      chooseLandingSlug({
        workspaces: WORKSPACES,
        serverLastWorkspaceId: WS_OTHER,
        cached: { v: 1, workspaceId: WS_OTHER, pending: true },
      }),
    ).toBe("ada");
  });
});
