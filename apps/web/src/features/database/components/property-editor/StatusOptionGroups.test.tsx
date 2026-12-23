// @vitest-environment jsdom
import { OptionId, type PropertyDef, PropertyId } from "@tn/core/contracts";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { StatusOptionGroups } from "./StatusOptionGroups.tsx";

setupDom();

type StatusDef = Extract<PropertyDef, { type: "status" }>;
const idea = OptionId.parse("00000000-0000-4000-8000-000000000001");
const build = OptionId.parse("00000000-0000-4000-8000-000000000002");

const ID = PropertyId.parse("00000000-0000-4000-8000-0000000000a1");
const GROUPS = [
  { id: "to_do", name: "To-do" },
  { id: "in_progress", name: "In progress" },
  { id: "complete", name: "Complete" },
] as const;

/** A status whose three groups hold the given option ids. */
function def(groups: [OptionId[], OptionId[], OptionId[]], names: Record<string, string> = {}): StatusDef {
  const options = groups.flat().map((id) => ({ id, name: names[id] ?? "?", color: "gray" as const }));
  return { v: 1, id: ID, name: "Stage", type: "status", config: { options, groups: GROUPS.map((g, i) => ({ ...g, optionIds: groups[i] ?? [] })) } };
}

const withTwo = (): StatusDef => def([[idea, build], [], []], { [idea]: "Idea", [build]: "Build" });

const groupsOf = (onSave: ReturnType<typeof vi.fn>): string[][] =>
  onSave.mock.calls[0]?.[0].groups.map((g: { optionIds: string[] }) => g.optionIds) ?? [];

describe("StatusOptionGroups", () => {
  it("shows all three headings for a new status, each with an add button", () => {
    render(<StatusOptionGroups def={def([[], [], []])} onSave={vi.fn()} />);
    expect([...document.querySelectorAll(".prop-editor__group")].map((g) => g.textContent)).toEqual(["To-do", "In progress", "Complete"]);
    expect(screen.getAllByRole("button", { name: /^Add an option to/ })).toHaveLength(3);
  });

  it("adds an option to the group whose button was used", () => {
    const onSave = vi.fn();
    render(<StatusOptionGroups def={def([[], [], []])} onSave={onSave} />);
    fireEvent.click(screen.getByRole("button", { name: "Add an option to In progress" }));
    const input = screen.getByLabelText("New option name");
    fireEvent.change(input, { target: { value: "Reviewing" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const config = onSave.mock.calls[0]?.[0];
    expect(config.options.map((o: { name: string }) => o.name)).toEqual(["Reviewing"]);
    expect(config.groups.map((g: { optionIds: string[] }) => g.optionIds.length)).toEqual([0, 1, 0]);
  });

  it("Alt+Down on the last option of a group moves it to the start of the next one", () => {
    const onSave = vi.fn();
    render(<StatusOptionGroups def={withTwo()} onSave={onSave} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Reorder Build" }), { key: "ArrowDown", altKey: true });
    expect(groupsOf(onSave)).toEqual([[idea], [build], []]);
  });

  it("dropping an option below an empty group's heading puts it in that group", () => {
    const onSave = vi.fn();
    render(<StatusOptionGroups def={withTwo()} onSave={onSave} />);
    // Rows: [To-do, Idea, Build, In progress, Complete], 40px each; the pointer ends below "Complete".
    document.querySelectorAll<HTMLElement>("[data-reorder-row]").forEach((row, i) => {
      row.getBoundingClientRect = () => new DOMRect(0, i * 40, 100, 40);
    });
    const handle = screen.getByRole("button", { name: "Reorder Idea" });
    fireEvent.pointerDown(handle, { pointerId: 1, isPrimary: true, button: 0, clientY: 60 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 190 });
    expect(groupsOf(onSave)).toEqual([[build], [], [idea]]);
  });
});
