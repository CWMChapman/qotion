// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../test/dom.ts";
import { INITIAL_WRITE_STATE, nextWriteState, type ReadOnlyReason, type WriteState } from "../collab/writeState.ts";
import { ReadOnlyBanner } from "./ReadOnlyBanner.tsx";

setupDom();

const read = (reason: ReadOnlyReason): string => JSON.stringify({ type: "read-only", reason });

describe("ReadOnlyBanner", () => {
  it.each<[ReadOnlyReason, RegExp]>([
    ["editor-outdated", /out of date/i],
    ["permission", /not edit it/i],
    ["too-large", /too large/i],
  ])("renders the %s reason from a read-only message", (reason, text) => {
    const state = nextWriteState(INITIAL_WRITE_STATE, read(reason));
    render(<ReadOnlyBanner state={state} />);
    expect(screen.getByRole("status").textContent).toMatch(text);
  });

  it("renders nothing for a trashed page (the page's Trash banner covers it)", () => {
    render(<ReadOnlyBanner state={nextWriteState(INITIAL_WRITE_STATE, read("trashed"))} />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("offers reload only for editor-outdated", async () => {
    const onReload = vi.fn();
    const outdated: WriteState = nextWriteState(INITIAL_WRITE_STATE, read("editor-outdated"));
    const { unmount } = render(<ReadOnlyBanner state={outdated} onReload={onReload} />);
    await userEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(onReload).toHaveBeenCalledTimes(1);
    unmount();

    render(<ReadOnlyBanner state={nextWriteState(INITIAL_WRITE_STATE, read("trashed"))} />);
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
  });

  it("clears on a writable message and ignores unknown ones", () => {
    const denied = nextWriteState(INITIAL_WRITE_STATE, read("permission"));
    expect(nextWriteState(denied, "not json")).toBe(denied);
    const { rerender } = render(<ReadOnlyBanner state={denied} />);
    expect(screen.getByRole("status")).toBeTruthy();
    rerender(<ReadOnlyBanner state={nextWriteState(denied, JSON.stringify({ type: "writable" }))} />);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
