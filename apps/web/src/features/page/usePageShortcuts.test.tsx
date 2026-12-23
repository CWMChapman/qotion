// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { usePageShortcuts } from "./usePageShortcuts.ts";

setupDom();
vi.hoisted(() => {
  Object.defineProperty(navigator, "userAgent", { value: "Macintosh", configurable: true });
});

function Harness({ duplicate, modal }: { duplicate: () => void; modal: boolean }) {
  usePageShortcuts({ copyLink: () => {}, duplicate });
  return modal ? <div role="dialog" aria-modal="true" /> : null;
}

describe("page shortcuts on macOS", () => {
  it("takes ⌘D but leaves Ctrl+D to text editing", () => {
    const duplicate = vi.fn();
    render(<Harness duplicate={duplicate} modal={false} />);
    fireEvent.keyDown(document.body, { key: "d", ctrlKey: true });
    expect(duplicate).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "d", metaKey: true });
    expect(duplicate).toHaveBeenCalledOnce();
  });

  it("does nothing while a modal dialog is open", () => {
    const duplicate = vi.fn();
    render(<Harness duplicate={duplicate} modal />);
    fireEvent.keyDown(document.body, { key: "d", metaKey: true });
    expect(duplicate).not.toHaveBeenCalled();
  });
});
