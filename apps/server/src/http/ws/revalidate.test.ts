import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIXED_NOW } from "../../../test/harness/clock.ts";
import { createWsRevalidator, type WsRevalidateDeps } from "./revalidate.ts";

describe("ws revalidation timer", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("reports a failed pass and still runs the next one", async () => {
    const failure = new Error("Connection terminated unexpectedly");
    const conn = { sessionId: "s1", workspaceId: null };
    const registry = { allConnections: () => [conn] } as unknown as WsRevalidateDeps["registry"];
    const validSessionIds = vi.fn().mockRejectedValueOnce(failure).mockResolvedValue(new Set(["s1"]));
    const onError = vi.fn();
    const revalidator = createWsRevalidator({
      registry,
      auth: { validSessionIds },
      access: {} as WsRevalidateDeps["access"],
      now: () => FIXED_NOW,
      onError,
      tickIntervalMs: 2_000,
      jitterMs: 0,
      heartbeatIntervalMs: 1_000_000,
    });
    revalidator.start();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(validSessionIds).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledTimes(1);
    revalidator.stop();
  });
});
