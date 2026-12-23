import { UserId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/errors.ts";
import { createRevocationHandler, probeWorkspaceAccess } from "./revocation.ts";

const USER_A = UserId.parse("01950000-0000-7000-8000-00000000000a");

describe("createRevocationHandler", () => {
  it("probes current workspaces on reset reason access_changed and ignores epoch", async () => {
    const probe = vi.fn(async () => "ok" as const);
    const handler = createRevocationHandler({
      probe,
      currentWorkspaces: () => [
        { userId: USER_A, workspaceId: "w1" },
        { userId: USER_A, workspaceId: "w1" },
        { userId: USER_A, workspaceId: "w2" },
      ],
      cachedWorkspaces: () => [{ userId: USER_A, workspaceId: "w3" }],
      isOnline: () => true,
    });

    await handler.onReset({ reason: "epoch" });
    expect(probe).not.toHaveBeenCalled();

    await handler.onReset({ reason: "access_changed" });
    expect(probe).toHaveBeenCalledTimes(2);
    expect(probe).toHaveBeenNthCalledWith(1, USER_A, "w1");
    expect(probe).toHaveBeenNthCalledWith(2, USER_A, "w2");
  });

  it("onBoot probes cached workspaces only when online", async () => {
    const probe = vi.fn(async () => "ok" as const);
    let online = false;
    const handler = createRevocationHandler({
      probe,
      currentWorkspaces: () => [],
      cachedWorkspaces: () => [{ userId: USER_A, workspaceId: "w3" }],
      isOnline: () => online,
    });

    await handler.onBoot();
    expect(probe).not.toHaveBeenCalled();

    online = true;
    await handler.onBoot();
    expect(probe).toHaveBeenCalledTimes(1);
    expect(probe).toHaveBeenCalledWith(USER_A, "w3");
  });

  it("reports and wipes a 404 even with nothing cached, and changes nothing on a network error", async () => {
    let failure: Error = new ApiError("NOT_FOUND", "No workspace", { status: 404 });
    const wipe = vi.fn(async () => undefined);
    const onGone = vi.fn();
    const target = { userId: USER_A, workspaceId: "w1" };
    const handler = createRevocationHandler({
      probe: (userId, workspaceId) =>
        probeWorkspaceAccess(userId, workspaceId, {
          client: { get: () => Promise.reject(failure) },
          accounts: { indexFor: () => 0, refresh: async () => [] },
          hasCached: async () => false,
          wipe,
          wipeUncached: true,
        }),
      onGone,
      currentWorkspaces: () => [target],
    });

    await handler.onReset({ reason: "access_changed" });
    expect(wipe).toHaveBeenCalledWith(USER_A, "w1");
    expect(onGone).toHaveBeenCalledWith(target);

    failure = new TypeError("Offline");
    await handler.onReset({ reason: "access_changed" });
    expect(wipe).toHaveBeenCalledTimes(1);
    expect(onGone).toHaveBeenCalledTimes(1);
  });
});
