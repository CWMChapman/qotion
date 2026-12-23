import { UserId, WorkspaceId } from "@tn/core/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isServerReachable, resetConnectivity, UNREACHABLE_AFTER_MS } from "../offline/connectivity.ts";
import { getSocket } from "./hub.ts";
import type { SocketStatus } from "./socketTypes.ts";

const emitters = vi.hoisted((): Array<(status: string) => void> => []);

vi.mock("./socket.ts", () => ({
  createSocket: () => ({
    onStatus: (fn: (status: string) => void) => {
      emitters.push(fn);
      fn("connecting");
      return () => {};
    },
  }),
}));

const userId = UserId.parse("01950000-0000-7000-8000-0000000000c1");
let nextAccount = 0;

/** A new socket (own account index, so no test reuses another's) and the way to drive its status. */
function openSocket(): (status: SocketStatus) => void {
  getSocket((nextAccount += 1), userId, WorkspaceId.parse("01950000-0000-7000-8000-000000000003"));
  const emit = emitters.at(-1);
  if (emit === undefined) throw new Error("no socket created");
  return emit;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", { location: { protocol: "http:", host: "localhost" } });
});

afterEach(() => {
  for (const emit of emitters.splice(0)) emit("closed");
  resetConnectivity();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("getSocket reachability", () => {
  it("does not count a slow first dial", () => {
    openSocket();
    vi.advanceTimersByTime(UNREACHABLE_AFTER_MS * 2);
    expect(isServerReachable()).toBe(true);
  });

  it("counts a drop after the socket was open", () => {
    const emit = openSocket();
    emit("open");
    emit("connecting");
    vi.advanceTimersByTime(UNREACHABLE_AFTER_MS);
    expect(isServerReachable()).toBe(false);
    emit("open");
    expect(isServerReachable()).toBe(true);
  });

  it("keeps the failure of one socket when another closes", () => {
    const old = openSocket();
    const next = openSocket();
    next("open");
    next("connecting");
    old("closed");
    vi.advanceTimersByTime(UNREACHABLE_AFTER_MS);
    expect(isServerReachable()).toBe(false);
    next("closed");
    expect(isServerReachable()).toBe(true);
  });
});
