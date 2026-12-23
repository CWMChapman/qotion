// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { type EmojiEditor, withEmojiCleanup } from "./emojiEscape.ts";

const press = (key: string): boolean => window.dispatchEvent(new KeyboardEvent("keydown", { key }));

describe("withEmojiCleanup", () => {
  it("removes nothing when Escape comes after the picker has already closed", () => {
    const transact = vi.fn();
    const editor: EmojiEditor = { focus: vi.fn(), transact };
    const [item] = withEmojiCleanup([{ title: "Emoji", key: "emoji", onItemClick: () => {} } as never], editor);
    item?.onItemClick();
    const picker = document.body.appendChild(document.createElement("span"));
    picker.className = "bn-suggestion-decorator";
    press("Enter");
    picker.remove();
    press("Escape");
    expect(transact).not.toHaveBeenCalled();
  });
});
