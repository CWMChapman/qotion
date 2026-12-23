// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { useRef, type ReactElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useInitialFocus } from "./useInboxKeyboard.ts";

function Panel({ rows, loading }: { rows: string[]; loading: boolean }): ReactElement {
  const ref = useRef<HTMLElement>(null);
  useInitialFocus(ref, rows.length, loading);
  return (
    <aside ref={ref}>
      <button type="button" className="inbox-panel__filter">
        Unread
      </button>
      {rows.map((row) => (
        <button key={row} type="button" className="inbox-panel__item">
          {row}
        </button>
      ))}
    </aside>
  );
}

const button = (name: string): HTMLElement => screen.getByRole("button", { name });

describe("useInitialFocus", () => {
  afterEach(cleanup);

  it("moves from the filter to the first row when the initial load ends", () => {
    const view = render(<Panel rows={[]} loading />);
    expect(document.activeElement).toBe(button("Unread"));
    view.rerender(<Panel rows={["old"]} loading={false} />);
    expect(document.activeElement).toBe(button("old"));
  });

  it("keeps focus on the same row when a notification is prepended", () => {
    const view = render(<Panel rows={["old"]} loading={false} />);
    view.rerender(<Panel rows={["new", "old"]} loading={false} />);
    expect(document.activeElement).toBe(button("old"));
  });

  it("keeps focus on the filter when rows arrive after an empty load", () => {
    const view = render(<Panel rows={[]} loading={false} />);
    view.rerender(<Panel rows={["new"]} loading={false} />);
    expect(document.activeElement).toBe(button("Unread"));
  });
});
