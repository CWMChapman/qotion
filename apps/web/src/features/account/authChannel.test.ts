// @vitest-environment jsdom
import { UserId } from "@tn/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { onSignedOut } from "./authChannel.ts";

const USER = UserId.parse("01950000-0000-7000-8000-000000000001");

describe("authChannel", () => {
  const other = new BroadcastChannel("tn:v1:auth");
  afterEach(() => vi.unstubAllGlobals());

  it("delivers another tab's valid signed-out message and ignores anything else", async () => {
    const listener = vi.fn();
    const off = onSignedOut(listener);
    other.postMessage({ type: "nonsense" });
    other.postMessage({ type: "signed-out", userId: USER });
    await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(USER));
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    other.close();
  });

  it("falls back to the storage event without BroadcastChannel", async () => {
    vi.resetModules();
    vi.stubGlobal("BroadcastChannel", undefined);
    const fresh = await import("./authChannel.ts");
    const listener = vi.fn();
    const off = fresh.onSignedOut(listener);
    const newValue = JSON.stringify({ type: "signed-out", userId: USER });
    window.dispatchEvent(new StorageEvent("storage", { key: "tn:v1:auth-signal", newValue }));
    expect(listener).toHaveBeenCalledWith(USER);
    off();
  });
});
