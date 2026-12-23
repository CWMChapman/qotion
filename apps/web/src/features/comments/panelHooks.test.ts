// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Thread } from "@tn/core/contracts";
import { setupDom } from "../../test/dom.ts";
import { useThreadFocus } from "./panelHooks.ts";

setupDom();

const thread = (resolvedAt: string | null) => [{ id: "t1", resolvedAt } as Thread];

describe("useThreadFocus", () => {
  it("switches tab once per link, not again when that thread is resolved", () => {
    const onTab = vi.fn();
    const hook = renderHook(({ threads }) => useThreadFocus("t1", threads, onTab), { initialProps: { threads: thread(null) } });
    hook.rerender({ threads: thread("2026-01-01T00:00:00.000Z") });
    expect(onTab.mock.calls).toEqual([["open"]]);
  });
});
