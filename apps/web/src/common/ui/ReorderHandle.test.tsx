// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { ReorderHandle } from "./ReorderHandle.tsx";

setupDom();

function List({ onMove }: { onMove: (name: string) => (to: number) => void }) {
  return (
    <div>
      {["One", "Two", "Three"].map((name, i) => (
        <div key={name} data-reorder-row>
          <ReorderHandle name={name} index={i} onMove={onMove(name)} />
        </div>
      ))}
    </div>
  );
}

/** Rows 40px tall, stacked from the top; jsdom has no layout. */
function layOut(): void {
  document.querySelectorAll<HTMLElement>("[data-reorder-row]").forEach((row, i) => {
    row.getBoundingClientRect = () => new DOMRect(0, i * 40, 100, 40);
  });
}

describe("ReorderHandle", () => {
  it("is a focusable button named for what it moves", () => {
    render(<List onMove={() => vi.fn()} />);
    const handle = screen.getByRole("button", { name: "Reorder Two" });
    expect(handle.tabIndex).toBe(0);
  });

  it("Alt+Down and Alt+Up ask for the neighbouring place", () => {
    const moves: Array<[string, number]> = [];
    render(<List onMove={(name) => (to) => moves.push([name, to])} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Reorder Two" }), { key: "ArrowDown", altKey: true });
    fireEvent.keyDown(screen.getByRole("button", { name: "Reorder Two" }), { key: "ArrowUp", altKey: true });
    expect(moves).toEqual([["Two", 2], ["Two", 0]]);
  });

  it("does nothing at the ends, or without Alt", () => {
    const onMove = vi.fn();
    render(<List onMove={() => onMove} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Reorder One" }), { key: "ArrowUp", altKey: true });
    fireEvent.keyDown(screen.getByRole("button", { name: "Reorder Three" }), { key: "ArrowDown", altKey: true });
    fireEvent.keyDown(screen.getByRole("button", { name: "Reorder Two" }), { key: "ArrowDown" });
    expect(onMove).not.toHaveBeenCalled();
  });

  it("a drag shows the drop line and moves the row where the pointer is released", () => {
    const moves: Array<[string, number]> = [];
    render(<List onMove={(name) => (to) => moves.push([name, to])} />);
    layOut();
    const handle = screen.getByRole("button", { name: "Reorder One" });
    fireEvent.pointerDown(handle, { pointerId: 1, isPrimary: true, button: 0, clientY: 20 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 110 });
    const rows = [...document.querySelectorAll<HTMLElement>("[data-reorder-row]")];
    expect(rows.map((r) => r.dataset.drop)).toEqual([undefined, undefined, "after"]);
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 110 });
    expect(moves).toEqual([["One", 2]]);
    expect(rows.every((r) => r.dataset.drop === undefined)).toBe(true);
  });

  it("releasing where it started moves nothing", () => {
    const onMove = vi.fn();
    render(<List onMove={() => onMove} />);
    layOut();
    const handle = screen.getByRole("button", { name: "Reorder Two" });
    fireEvent.pointerDown(handle, { pointerId: 1, isPrimary: true, button: 0, clientY: 60 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 60 });
    expect(onMove).not.toHaveBeenCalled();
  });

  it("a non-primary button or pointer does not start a drag", () => {
    const onMove = vi.fn();
    render(<List onMove={() => onMove} />);
    layOut();
    const handle = screen.getByRole("button", { name: "Reorder One" });
    fireEvent.pointerDown(handle, { pointerId: 1, isPrimary: true, button: 2, clientY: 20 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 110 });
    fireEvent.pointerDown(handle, { pointerId: 2, isPrimary: false, button: 0, clientY: 20 });
    fireEvent.pointerUp(handle, { pointerId: 2, clientY: 110 });
    expect(onMove).not.toHaveBeenCalled();
  });
});
