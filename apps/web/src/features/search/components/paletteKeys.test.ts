import type { KeyboardEvent } from "react";
import { describe, expect, it, vi } from "vitest";
import { onInputKey } from "./paletteKeys.ts";
import type { DisplayItem } from "./useSearchPanel.ts";

const ITEM = { key: "p1", pageId: "p1" } as DisplayItem;

type Init = { isComposing?: boolean; keyCode?: number; metaKey?: boolean; ctrlKey?: boolean };

function press(init: Init, stale = false) {
  const go = vi.fn();
  const panel = { items: [ITEM], cur: 0, stale, moveActive: vi.fn(), openInNewTab: vi.fn(), holdEnter: vi.fn() };
  const event = {
    key: "Enter",
    keyCode: init.keyCode ?? 13,
    nativeEvent: { isComposing: init.isComposing ?? false },
    metaKey: init.metaKey ?? false,
    ctrlKey: init.ctrlKey ?? false,
    preventDefault: vi.fn(),
  } as unknown as KeyboardEvent<HTMLInputElement>;
  onInputKey(event, { panel, go, close: vi.fn() });
  return { go, panel };
}

describe("palette Enter", () => {
  it("opens the highlighted result", () => {
    expect(press({}).go).toHaveBeenCalledWith(ITEM);
  });

  it.each([{ isComposing: true }, { keyCode: 229 }])("ignores an IME composing Enter %o", (init) => {
    expect(press(init).go).not.toHaveBeenCalled();
  });

  it("holds the Enter while the listed results answer an earlier query", () => {
    const { go, panel } = press({}, true);
    expect(go).not.toHaveBeenCalled();
    expect(panel.holdEnter).toHaveBeenCalledWith(go);
    expect(panel.holdEnter).toHaveBeenCalledTimes(1);
  });

  it.each([{ metaKey: true }, { ctrlKey: true }])("drops a new-tab Enter on stale results %o", (init) => {
    const { go, panel } = press(init, true);
    expect(panel.holdEnter).not.toHaveBeenCalled();
    expect(panel.openInNewTab).not.toHaveBeenCalled();
    expect(go).not.toHaveBeenCalled();
  });
});
