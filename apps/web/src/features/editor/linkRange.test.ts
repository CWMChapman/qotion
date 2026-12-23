import { describe, expect, it, vi } from "vitest";
import { toastStore } from "../../common/ui/toast.ts";
import { setLinkRange } from "./linkRange.ts";

type Editor = Parameters<typeof setLinkRange>[0];

describe("setLinkRange", () => {
  it("writes nothing to a read-only editor", () => {
    const transact = vi.fn();
    setLinkRange({ isEditable: false, transact } as unknown as Editor, () => ({ from: 1, to: 2 }), null);
    expect(transact).not.toHaveBeenCalled();
  });

  it("says so when the linked text is gone", () => {
    const transact = vi.fn();
    setLinkRange({ isEditable: true, transact } as unknown as Editor, () => null, "https://example.org");
    expect(transact).not.toHaveBeenCalled();
    expect(toastStore.getState()).toHaveLength(1);
    toastStore.clear();
  });
});
