// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { PropertyDefParsed } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { EditableValue } from "./EditableValue.tsx";
import { uid } from "./test-api.ts";

setupDom();

const PERCENT = { v: 1, id: uid(62), name: "Done", type: "number", config: { format: "percent" } } as unknown as PropertyDefParsed;

describe("number editor", () => {
  it("keeps a decimal comma open with a message instead of storing a bigger number, and takes 50%", () => {
    const onChange = vi.fn();
    render(<EditableValue def={PERCENT} value={null} zone="UTC" variant="peek" onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit Done" }));
    const input = screen.getByRole("textbox", { name: "Done" });
    fireEvent.change(input, { target: { value: "1,5" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("alert").textContent).toBe("Not a number");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "50%" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(50);
  });
});
