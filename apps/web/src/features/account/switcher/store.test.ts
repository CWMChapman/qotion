// @vitest-environment jsdom
import { type DeviceAccount, UserId, WorkspaceId, type WorkspaceSummary } from "@tn/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../common/api/errors.ts";
import { ACCOUNTS_STORAGE_KEY } from "../../../common/offline/accounts.ts";
import { wipeUser } from "../../../common/offline/wipe.ts";
import type { SwitcherApi } from "./api.ts";
import { createSwitcherStore } from "./store.ts";

const USER_0 = UserId.parse("01950000-0000-7000-8000-000000000001");
const USER_1 = UserId.parse("01950000-0000-7000-8000-000000000002");
const WS_0 = WorkspaceId.parse("01950000-0000-7000-8000-000000000010");
const WS_1 = WorkspaceId.parse("01950000-0000-7000-8000-000000000011");
const WS_NEW = WorkspaceId.parse("01950000-0000-7000-8000-000000000012");

const ACCOUNT_0: DeviceAccount = {
  index: 0,
  userId: USER_0,
  email: "ada@test.local",
  name: "Ada",
  image: null,
};

const ACCOUNT_1: DeviceAccount = {
  index: 1,
  userId: USER_1,
  email: "bob@test.local",
  name: "Bob",
  image: null,
};

const WORKSPACE_0: WorkspaceSummary = {
  id: WS_0,
  slug: "ada-1a2b",
  name: "Ada's workspace",
  icon: null,
  kind: "personal",
  role: "owner",
};

const WORKSPACE_1: WorkspaceSummary = {
  id: WS_1,
  slug: "bob-9z9z",
  name: "Bob's workspace",
  icon: "🚀",
  kind: "shared",
  role: "member",
};

const WORKSPACE_NEW: WorkspaceSummary = {
  id: WS_NEW,
  slug: "design-team",
  name: "Design team",
  icon: null,
  kind: "shared",
  role: "owner",
};

function createFakeApi(overrides: Partial<SwitcherApi> = {}): SwitcherApi {
  return {
    listAccounts: vi.fn(async () => [ACCOUNT_0, ACCOUNT_1]),
    refreshAccounts: vi.fn(async () => [ACCOUNT_0, ACCOUNT_1]),
    listWorkspaces: vi.fn(async (index: number) => (index === 0 ? [WORKSPACE_0] : [WORKSPACE_1])),
    createWorkspace: vi.fn(async () => WORKSPACE_NEW),
    signOut: vi.fn(async () => undefined),
    ...overrides,
  };
}

vi.mock("../../../common/offline/wipe.ts", () => ({ wipeUser: vi.fn(async () => undefined) }));

describe("switcher store", () => {
  afterEach(() => localStorage.clear());

  it("groups workspaces under each signed-in account", async () => {
    const api = createFakeApi();
    const store = createSwitcherStore({ api });

    await store.actions.load();

    const { accounts, status } = store.getState();
    expect(status).toBe("ready");
    expect(accounts).toHaveLength(2);
    expect(accounts[0]).toEqual({
      ...ACCOUNT_0,
      workspaces: [WORKSPACE_0],
      status: "ready",
    });
    expect(accounts[1]).toEqual({
      ...ACCOUNT_1,
      workspaces: [WORKSPACE_1],
      status: "ready",
    });
  });

  it("marks only the failing account as error when one account's workspace load fails", async () => {
    const api = createFakeApi({
      listWorkspaces: vi.fn(async (index: number) => {
        if (index === 1) throw new Error("network down");
        return [WORKSPACE_0];
      }),
    });
    const store = createSwitcherStore({ api });

    await store.actions.load();

    const { accounts, status } = store.getState();
    expect(status).toBe("ready");
    expect(accounts[0]?.status).toBe("ready");
    expect(accounts[0]?.workspaces).toEqual([WORKSPACE_0]);
    expect(accounts[1]?.status).toBe("error");
    expect(accounts[1]?.workspaces).toEqual([]);
  });

  it("falls back to the remembered accounts when the account list cannot be reached", async () => {
    localStorage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify([{ index: 0, userId: USER_0, name: "Ada" }]));
    const api = createFakeApi({
      listAccounts: vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    });
    const store = createSwitcherStore({ api });

    await store.actions.load();

    expect(store.getState().status).toBe("offline");
    expect(store.getState().accounts).toEqual([
      { index: 0, userId: USER_0, name: "Ada", email: "", image: null, workspaces: [], status: "ready" },
    ]);
  });

  it("goes offline when the remembered account list resolves but the server cannot be reached", async () => {
    let reachable = true;
    const api = createFakeApi({
      listWorkspaces: vi.fn(async () => {
        if (!reachable) throw new ApiError("NETWORK", "Failed to fetch", { status: 0 });
        return [WORKSPACE_0];
      }),
    });
    const store = createSwitcherStore({ api });
    await store.actions.load();

    reachable = false;
    await store.actions.load();

    expect(store.getState().status).toBe("offline");
    expect(store.getState().accounts[0]).toMatchObject({ workspaces: [WORKSPACE_0], status: "ready" });
  });

  it("signOut(1) signs out account 1 and keeps account 0", async () => {
    const api = createFakeApi({
      refreshAccounts: vi.fn(async () => [ACCOUNT_0]),
    });
    const store = createSwitcherStore({ api });

    await store.actions.load();
    await store.actions.signOut(1);

    expect(api.signOut).toHaveBeenCalledWith(1, USER_1);
    expect(wipeUser).toHaveBeenCalledWith(USER_1);
    const { accounts } = store.getState();
    expect(accounts).toEqual([
      {
        ...ACCOUNT_0,
        workspaces: [WORKSPACE_0],
        status: "ready",
      },
    ]);
  });

  it("create appends the new workspace to the target account", async () => {
    const api = createFakeApi();
    const store = createSwitcherStore({ api });

    await store.actions.load();
    const created = await store.actions.create(0, "Design team");

    expect(api.createWorkspace).toHaveBeenCalledWith(0, USER_0, "Design team");
    expect(created).toEqual(WORKSPACE_NEW);
    expect(store.getState().accounts[0]?.workspaces).toEqual([WORKSPACE_0, WORKSPACE_NEW]);
  });
});
