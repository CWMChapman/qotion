// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { Sheet } from "./Sheet.tsx";

setupDom();

function Harness({ log }: { log: (what: string) => void }) {
  const [root, setRoot] = useState(true);
  const [child, setChild] = useState(false);
  return (
    <Sheet
      open={root}
      variant="bottom"
      onClose={() => {
        log("root");
        setRoot(false);
      }}
    >
      <button type="button" onClick={() => setChild(true)}>
        more
      </button>
      <Sheet
        open={child}
        variant="bottom"
        title="Child"
        onClose={() => {
          log("child");
          setChild(false);
        }}
      >
        inner
      </Sheet>
    </Sheet>
  );
}

describe("Sheet", () => {
  it("pushes a nested sheet as a panel with one scrim, and Back pops it", () => {
    const log = vi.fn();
    render(<Harness log={log} />);
    fireEvent.click(screen.getByRole("button", { name: "more" }));
    expect(screen.getByText("inner")).toBeTruthy();
    expect(screen.getByText("Child")).toBeTruthy();
    expect(document.querySelectorAll(".sheet-scrim")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByText("inner")).toBeNull();
    expect(log.mock.calls).toEqual([["child"]]);
  });

  it("closes every panel, top first, on Escape and unlocks scrolling", async () => {
    const log = vi.fn();
    render(<Harness log={log} />);
    expect(document.documentElement.style.overflow).toBe("hidden");
    fireEvent.click(screen.getByRole("button", { name: "more" }));
    await act(async () => {
      fireEvent.keyDown(document.body, { key: "Escape" });
    });
    expect(log.mock.calls).toEqual([["child"], ["root"]]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.documentElement.style.overflow).toBe("");
  });

  it("shows the pushed sheet's current title and end node in the header", () => {
    const saved = vi.fn();
    function Editor() {
      const [value, setValue] = useState("a");
      return (
        <Sheet open variant="bottom" onClose={vi.fn()}>
          <Sheet
            open
            variant="bottom"
            title={`Edit ${value}`}
            onClose={vi.fn()}
            end={
              <button type="button" onClick={() => saved(value)}>
                Done
              </button>
            }
          >
            <input aria-label="value" value={value} onChange={(e) => setValue(e.target.value)} />
          </Sheet>
        </Sheet>
      );
    }
    render(<Editor />);
    fireEvent.change(screen.getByLabelText("value"), { target: { value: "b" } });
    expect(screen.getByText("Edit b")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(saved.mock.calls).toEqual([["b"]]);
  });
});
