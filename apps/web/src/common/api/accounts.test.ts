import { UserId, type DeviceAccount } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { createAccountDirectory, type OfflineAccountStore } from "./accounts.ts";
import { ApiError } from "./errors.ts";

const USER = UserId.parse("01950000-0000-7000-8000-00000000000a");
const ACCOUNT: DeviceAccount = { index: 0, userId: USER, email: "a@test.local", name: "Alice", image: null };
const REMEMBERED: DeviceAccount = { ...ACCOUNT, email: "" };

function memory(initial: readonly DeviceAccount[] = []): OfflineAccountStore & { saved: readonly DeviceAccount[] } {
  const store = {
    saved: initial,
    load: () => store.saved,
    save: (accounts: readonly DeviceAccount[]) => {
      store.saved = accounts;
    },
  };
  return store;
}

describe("account directory offline fallback", () => {
  it("remembers the server list on success", async () => {
    const offline = memory();
    const dir = createAccountDirectory(async () => ({ accounts: [ACCOUNT] }), offline);
    expect(await dir.refresh()).toEqual([ACCOUNT]);
    expect(offline.saved).toEqual([ACCOUNT]);
  });

  it("serves the remembered accounts on a network failure and resolves index and user id from them", async () => {
    const dir = createAccountDirectory(
      async () => Promise.reject(new ApiError("NETWORK", "Failed to fetch", { status: 0 })),
      memory([REMEMBERED]),
    );
    expect(await dir.refresh()).toEqual([REMEMBERED]);
    expect(dir.userIdFor(0)).toBe(USER);
    expect(dir.indexFor(USER)).toBe(0);
  });

  it("rethrows when nothing is remembered or the failure is not a network one", async () => {
    const network = new ApiError("NETWORK", "Failed to fetch", { status: 0 });
    await expect(createAccountDirectory(async () => Promise.reject(network), memory()).refresh()).rejects.toBe(network);
    const http = new ApiError("HTTP_ERROR", "boom", { status: 500 });
    await expect(createAccountDirectory(async () => Promise.reject(http), memory([REMEMBERED])).refresh()).rejects.toBe(http);
  });
});
