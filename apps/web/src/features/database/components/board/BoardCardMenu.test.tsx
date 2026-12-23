// @vitest-environment jsdom
import { type PropertyDefParsed, PropertyId, RowId, parseViewConfig, OptionId, ViewId, CollectionId } from "@tn/core/contracts";
import { type QueryRow, schemaOf } from "@tn/core/domain";
import type { ViewRendererProps } from "../view-body/types.ts";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { BoardCardMenu } from "./BoardCardMenu.tsx";

setupDom();

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const STAGE = PropertyId.parse(uid(21));
const TAG = PropertyId.parse(uid(22));
const TODO = OptionId.parse(uid(30));
const DONE = OptionId.parse(uid(31));
const RED = OptionId.parse(uid(32));
const ROW: QueryRow = { id: RowId.parse(uid(50)), createdTime: "2026-12-09T10:00:00.000Z", props: {} };
const CONFIG = parseViewConfig({
  v: 1,
  id: ViewId.parse(uid(40)),
  name: "Board",
  type: "board",
  visible: [],
  widths: {},
  sorts: [],
  quickFilters: [],
});

const stage: PropertyDefParsed = {
  v: 1,
  id: STAGE,
  name: "Stage",
  type: "status",
  config: {
    options: [{ id: DONE, name: "Shipped", color: "green" }, { id: TODO, name: "Idea", color: "gray" }],
    groups: [
      { id: "to_do", name: "To-do", optionIds: [TODO] },
      { id: "in_progress", name: "In progress", optionIds: [] },
      { id: "complete", name: "Complete", optionIds: [DONE] },
    ],
  },
};
const tag: PropertyDefParsed = { v: 1, id: TAG, name: "Tag", type: "select", config: { options: [{ id: RED, name: "Red", color: "red" }] } };

function open(def: PropertyDefParsed) {
  const view: ViewRendererProps = {
    dbRef: { collectionId: CollectionId.parse(uid(10)), viewId: CONFIG.id },
    onOpen: vi.fn(),
    config: CONFIG,
    schema: schemaOf([def]),
    ctx: { now: new Date("2026-12-09T12:00:00Z"), zone: "UTC", weekStart: 0 },
  };
  render(<BoardCardMenu view={view} row={ROW} groupBy={def.id} onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("menuitem", { name: /Move to group/ }));
}

const headings = (): string[] => [...document.querySelectorAll(".menu-heading")].map((h) => h.textContent ?? "");

describe("BoardCardMenu: Move to group", () => {
  it("lists a status board's options under group headings, with the No-value row last", () => {
    open(stage);
    expect(headings()).toEqual(["To-do", "Complete"]);
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent?.replace("✓", "")).slice(-3)).toEqual(["Idea", "Shipped", "No Stage"]);
  });

  it("keeps a select board flat", () => {
    open(tag);
    expect(headings()).toEqual([]);
    expect(screen.getByRole("menuitem", { name: "Red" })).toBeDefined();
    expect(screen.getByRole("menuitem", { name: /^No Tag/ })).toBeDefined();
  });
});
