// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef, type KeyboardEvent, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { useFocusTrap } from "./useFocusTrap.ts";

setupDom();
afterEach(cleanup);

interface DialogProps {
  onEscape: () => void;
  names?: [string, string];
  focusSecond?: boolean;
  onFirstKeyDown?: (event: KeyboardEvent) => void;
  children?: ReactElement | false;
}

function Dialog({ onEscape, names = ["First", "Last"], focusSecond, onFirstKeyDown, children }: DialogProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const second = useRef<HTMLButtonElement>(null);
  useFocusTrap(ref, focusSecond === true ? { onEscape, initialFocus: second } : { onEscape });
  return (
    <div ref={ref}>
      <button type="button" onKeyDown={onFirstKeyDown}>
        {names[0]}
      </button>
      <button type="button" ref={second}>
        {names[1]}
      </button>
      {children}
    </div>
  );
}

const button = (name: string): HTMLElement => screen.getByRole("button", { name });

describe("useFocusTrap", () => {
  it("cycles Tab, pulls escaped focus back, handles Escape and restores the opener", async () => {
    const onEscape = vi.fn();
    const view = (open: boolean) => (
      <>
        <button type="button">Opener</button>
        {open && <Dialog onEscape={onEscape} />}
      </>
    );
    const { rerender } = render(view(false));
    button("Opener").focus();
    rerender(view(true));
    expect(document.activeElement).toBe(button("First"));

    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(button("Last"));
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(button("First"));

    button("Opener").focus();
    await Promise.resolve();
    expect(document.activeElement).toBe(button("First"));

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onEscape).toHaveBeenCalledTimes(1);
    rerender(view(false));
    expect(document.activeElement).toBe(button("Opener"));
  });

  it("lets only the topmost of two nested traps act, then hands control back to the outer one", () => {
    const outer = vi.fn();
    const inner = vi.fn();
    const view = (open: boolean) => (
      <Dialog onEscape={outer}>{open && <Dialog onEscape={inner} names={["Inner first", "Inner last"]} />}</Dialog>
    );
    const { rerender } = render(view(false));
    button("Last").focus();
    rerender(view(true));
    expect(document.activeElement).toBe(button("Inner first"));

    // "Inner last" is not an edge of the outer trap, so only the inner one can wrap it.
    button("Inner last").focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(button("Inner first"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();

    rerender(view(false));
    expect(document.activeElement).toBe(button("Last"));
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(button("First"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(outer).toHaveBeenCalledTimes(1);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it("ignores an Escape that an inner element already handled", () => {
    const onEscape = vi.fn();
    render(<Dialog onEscape={onEscape} onFirstKeyDown={(event) => event.preventDefault()} />);
    fireEvent.keyDown(button("First"), { key: "Escape" });
    expect(onEscape).not.toHaveBeenCalled();
  });

  it("focuses initialFocus, and restores nothing when the opener is gone", () => {
    const view = (opener: boolean, open: boolean) => (
      <>
        {opener && <button type="button">Opener</button>}
        {open && <Dialog onEscape={vi.fn()} focusSecond />}
      </>
    );
    const { rerender } = render(view(true, false));
    const opener = button("Opener");
    opener.focus();
    rerender(view(true, true));
    expect(document.activeElement).toBe(button("Last"));

    const restore = vi.spyOn(opener, "focus");
    rerender(view(false, true));
    rerender(view(false, false));
    expect(restore).not.toHaveBeenCalled();
  });
});
