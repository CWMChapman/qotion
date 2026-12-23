// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { DateValue, PropertyDefParsed } from "@tn/core/contracts";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { EditableValue } from "./EditableValue.tsx";
import { uid } from "./test-api.ts";

setupDom();

const DATE = { v: 1, id: uid(60), name: "Due", type: "date", config: {} } as unknown as PropertyDefParsed;
const TEXT = { v: 1, id: uid(61), name: "Notes", type: "text", config: {} } as unknown as PropertyDefParsed;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("value editors", () => {
  it("the date picker takes focus, rejects an impossible date and commits a valid one on an outside press", () => {
    const onChange = vi.fn();
    render(<EditableValue def={DATE} value={null} zone="UTC" variant="peek" onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit Due" }));
    const input = screen.getByPlaceholderText("Type a date…");
    expect(document.activeElement).toBe(input);

    fireEvent.change(input, { target: { value: "2027-02-30" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("alert").textContent).toBe("Not a valid date");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "2027-03-02" } });
    fireEvent.pointerDown(document.body);
    fireEvent.click(document.body);
    expect(onChange).toHaveBeenCalledWith({ start: "2027-03-02" });
    expect(screen.queryByPlaceholderText("Type a date…")).toBeNull();
  });

  it("the text editor is as wide as the value it covers", () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(224);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 0, left: 0, right: 224, bottom: 34, width: 224, height: 34 } as DOMRect);
    render(<EditableValue def={TEXT} value={null} zone="UTC" variant="peek" onChange={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit Notes" }));

    expect(screen.getByRole("textbox", { name: "Notes" }).closest<HTMLElement>(".popover")?.style.width).toBe("224px");
  });
});

function Harness({ initial, onChange }: { initial: DateValue | null; onChange: (v: unknown) => void }) {
  const [value, setValue] = useState<unknown>(initial);
  const change = (next: unknown) => {
    setValue(next);
    onChange(next);
  };
  return <EditableValue def={DATE} value={value as DateValue | null} zone="Asia/Kolkata" variant="peek" onChange={change} />;
}

function openPicker(initial: DateValue | null) {
  const onChange = vi.fn();
  const { container } = render(<Harness initial={initial} onChange={onChange} />);
  const reopen = () => fireEvent.click(container.querySelector(".editable") as HTMLElement);
  reopen();
  return { onChange, reopen };
}

const toggle = (name: string) => fireEvent.click(screen.getByRole("switch", { name }));
// Grid days of the shown month come after any same-numbered day of the month before.
const day = (n: number) => fireEvent.click(screen.getAllByRole("button", { name: String(n) })[0] as HTMLElement);
const type = (name: string, text: string) => {
  const input = screen.getByRole("textbox", { name });
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
};

describe("date picker times and ranges", () => {
  const TIMED: DateValue = { start: "2026-12-01T07:00:00.000Z", end: "2026-12-01T08:00:00.000Z", zone: "Asia/Kolkata" };

  it("picking another day keeps the time, the length of the range and the zone", () => {
    const { onChange } = openPicker(TIMED);
    day(3);
    expect(onChange.mock.calls).toEqual([[{ start: "2026-12-03T07:00:00.000Z", end: "2026-12-03T08:00:00.000Z", zone: "Asia/Kolkata" }]]);
  });

  it("a typed day keeps the time too", () => {
    const { onChange } = openPicker(TIMED);
    type("Start date", "12/3/26");
    expect(onChange.mock.calls).toEqual([[{ start: "2026-12-03T07:00:00.000Z", end: "2026-12-03T08:00:00.000Z", zone: "Asia/Kolkata" }]]);
  });

  it("Include time adds 9:00 in the viewer zone, takes a typed time and round-trips back to a date", () => {
    const { onChange, reopen } = openPicker({ start: "2026-12-01" });
    toggle("Include time");
    expect(onChange).toHaveBeenLastCalledWith({ start: "2026-12-01T03:30:00.000Z", zone: "Asia/Kolkata" });
    type("Start time", "3:15 PM");
    expect(onChange).toHaveBeenLastCalledWith({ start: "2026-12-01T09:45:00.000Z", zone: "Asia/Kolkata" });
    reopen();
    toggle("Include time");
    expect(onChange).toHaveBeenLastCalledWith({ start: "2026-12-01" });
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it("End date adds an end the grid then sets, a later start pushes it, and off removes it", () => {
    const { onChange } = openPicker({ start: "2026-12-01" });
    toggle("End date");
    expect(onChange).toHaveBeenLastCalledWith({ start: "2026-12-01", end: "2026-12-01" });
    day(4);
    expect(onChange).toHaveBeenLastCalledWith({ start: "2026-12-01", end: "2026-12-04" });
    fireEvent.focus(screen.getByRole("textbox", { name: "Start date" }));
    day(8);
    expect(onChange).toHaveBeenLastCalledWith({ start: "2026-12-08", end: "2026-12-11" });
    toggle("End date");
    expect(onChange).toHaveBeenLastCalledWith({ start: "2026-12-08" });
  });

  it("rejects a time that is not one", () => {
    const { onChange } = openPicker(TIMED);
    type("Start time", "25:00");
    expect(screen.getByRole("alert").textContent).toBe("Not a valid time");
    expect(onChange).not.toHaveBeenCalled();
  });
});
