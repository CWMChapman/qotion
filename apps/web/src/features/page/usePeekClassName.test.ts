// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RowId } from "@tn/core/contracts";
import { usePeekClassName } from "./usePeekClassName.ts";

type Listener = (event: { event: string; pageId: string; changed: { smallText?: boolean } }) => void;
const fake = vi.hoisted(() => ({
  gets: [] as { pageId: string; resolve: (smallText: boolean) => void }[],
  events: null as unknown,
  reset: null as unknown,
}));
const account = vi.hoisted(() => ({ accountIndex: 0, userId: "u", workspace: { id: "w" } }));

vi.mock("../account/index.ts", () => ({ useAccount: () => account }));
vi.mock("./api.ts", () => ({
  pageApi: {
    get: (_ctx: unknown, pageId: string) =>
      new Promise((resolve) => fake.gets.push({ pageId, resolve: (smallText) => resolve({ page: { smallText } }) })),
  },
}));
vi.mock("../../common/realtime/index.ts", () => ({
  getSocket: () => ({
    subscribe: (listener: unknown) => {
      fake.events = listener;
      return () => undefined;
    },
    onReset: (listener: unknown) => {
      fake.reset = listener;
      return () => undefined;
    },
  }),
}));

const A = "01950000-0000-7000-8000-000000000101" as RowId;
const B = "01950000-0000-7000-8000-000000000102" as RowId;
const SMALL = "peek peek--small-text";

const respond = (index: number, smallText: boolean) => act(async () => fake.gets[index]?.resolve(smallText));
const change = (pageId: RowId, smallText: boolean) => act(() => (fake.events as Listener)({ event: "page.updated", pageId, changed: { smallText } }));
const open = () => renderHook(({ rowId }) => usePeekClassName(rowId), { initialProps: { rowId: A } });

beforeEach(() => {
  fake.gets.length = 0;
});
afterEach(cleanup);

describe("usePeekClassName", () => {
  it("follows the fetch, live changes and a reset's re-read", async () => {
    const hook = open();
    expect(hook.result.current).toBe("peek");
    await respond(0, true);
    expect(hook.result.current).toBe(SMALL);
    change(B, false);
    expect(hook.result.current).toBe(SMALL);
    change(A, false);
    expect(hook.result.current).toBe("peek");
    act(() => (fake.reset as () => void)());
    await respond(1, true);
    expect(hook.result.current).toBe(SMALL);
  });

  it("drops a response older than a live change", async () => {
    const hook = open();
    change(A, true);
    await respond(0, false);
    expect(hook.result.current).toBe(SMALL);
  });

  it("never shows one row's setting on another", async () => {
    const hook = open();
    await respond(0, true);
    hook.rerender({ rowId: B });
    expect(hook.result.current).toBe("peek");
    await respond(1, true);
    expect(hook.result.current).toBe(SMALL);
  });
});
