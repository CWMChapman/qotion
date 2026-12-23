// @vitest-environment jsdom
import { UserId, WorkspaceId, type DeviceAccount } from "@tn/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { watchSession, type SessionContext } from "./session.ts";

const mocks = vi.hoisted(() => ({
  statusListeners: [] as ((status: string) => void)[],
  lockUser: vi.fn(),
  markUserWiped: vi.fn(),
  signingOut: vi.fn(() => false),
}));

vi.mock("../../common/realtime/index.ts", () => ({
  getSocket: () => ({
    onStatus: (fn: (status: string) => void) => {
      mocks.statusListeners.push(fn);
      return () => undefined;
    },
  }),
}));
vi.mock("../../common/offline/sessionLock.ts", () => ({ lockUser: mocks.lockUser, unlockUser: vi.fn() }));
vi.mock("../../common/offline/db.ts", () => ({
  closeUserResources: vi.fn(),
  isUserWiped: () => false,
  markUserWiped: mocks.markUserWiped,
}));
vi.mock("./authChannel.ts", () => ({ isSigningOutHere: mocks.signingOut }));

const USER = UserId.parse("01950000-0000-7000-8000-000000000001");
const WORKSPACE = WorkspaceId.parse("01950000-0000-7000-8000-000000000002");
const account = (email: string): DeviceAccount => ({ index: 0, userId: USER, email, name: "A", image: null });

/** Starts watching, then drops an open socket (which runs the first check). */
function dropSocket(listAccounts: () => Promise<DeviceAccount[]>) {
  mocks.statusListeners.length = 0;
  const reboot = vi.fn(async () => undefined);
  const spy = vi.fn(listAccounts);
  const user = account("a@example.com");
  const ctx: SessionContext = {
    apiClient: { listAccounts: spy },
    getState: () => ({
      status: "ready",
      accounts: [user],
      current: { index: 0, user },
      workspace: { workspace: { id: WORKSPACE } },
    }),
    setState: () => undefined,
    subscribe: (listener) => {
      listener();
      return () => undefined;
    },
    reboot,
  };
  watchSession(ctx);
  const emit = mocks.statusListeners[0]!;
  emit("open");
  emit("connecting");
  return { listAccounts: spy, reboot };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("watchSession", () => {
  afterEach(() => {
    vi.clearAllMocks();
    mocks.signingOut.mockReturnValue(false);
  });

  it("locks and reboots, without wiping, when the list no longer has the user", async () => {
    const { reboot } = dropSocket(async () => []);
    await settle();
    expect(mocks.lockUser).toHaveBeenCalledWith(USER, "a@example.com");
    expect(reboot).toHaveBeenCalledTimes(1);
    expect(mocks.markUserWiped).not.toHaveBeenCalled();
  });

  it("checks again on `online` after a check that got no answer", async () => {
    const { listAccounts } = dropSocket(() => Promise.reject(new TypeError("offline")));
    await settle();
    expect(listAccounts).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("online"));
    expect(listAccounts).toHaveBeenCalledTimes(2);
  });

  it("does not lock on a remembered list (empty email)", async () => {
    const { reboot } = dropSocket(async () => [account("")]);
    await settle();
    expect(mocks.lockUser).not.toHaveBeenCalled();
    expect(reboot).not.toHaveBeenCalled();
  });

  it("does not lock while this tab is signing out", async () => {
    mocks.signingOut.mockReturnValue(true);
    const { reboot } = dropSocket(async () => []);
    await settle();
    expect(mocks.lockUser).not.toHaveBeenCalled();
    expect(reboot).not.toHaveBeenCalled();
  });
});
