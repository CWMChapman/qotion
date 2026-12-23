// @vitest-environment jsdom
import { CollectionBundle, CollectionId, OptionId, PropertyId, UserId, ViewId, WorkspaceId } from "@tn/core/contracts";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { configureApi, api } from "../../../../common/api/index.ts";
import { databaseApi } from "../../api.ts";
import { databaseActions } from "../../store.ts";
import { QuickChip } from "./QuickChip.tsx";
import { RuleTree } from "./RuleTree.tsx";
import { clearRuleFocus } from "./ruleHelpers.ts";

setupDom();

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const WS = WorkspaceId.parse(uid(1));
const USER = UserId.parse(uid(2));
const C = CollectionId.parse(uid(10));
const TITLE = PropertyId.parse(uid(20));
const STAGE = PropertyId.parse(uid(21));
const TAG = PropertyId.parse(uid(22));
const [TODO, DOING, DONE, RED] = [30, 31, 32, 33].map((n) => OptionId.parse(uid(n)));
const V = ViewId.parse(uid(40));
const AT = "2026-12-09T10:00:00.000Z";
const DB_REF = { collectionId: C, viewId: V };

function bundle(rule: { propertyId: string; operator: string; optionId: string | undefined }): CollectionBundle {
  return CollectionBundle.parse({
    collection: { id: C, workspaceId: WS, teamId: uid(4), title: "Tasks", description: "", isInline: false, parentPageId: null, version: 1, createdAt: AT, updatedAt: AT },
    properties: [
      { collectionId: C, def: { v: 1, id: TITLE, name: "Name", type: "title", config: {} }, position: "a0", version: 1 },
      {
        collectionId: C,
        def: {
          v: 1,
          id: STAGE,
          name: "Stage",
          type: "status",
          config: {
            options: [
              { id: DONE, name: "Shipped", color: "green" },
              { id: TODO, name: "Idea", color: "gray" },
              { id: DOING, name: "Building", color: "blue" },
            ],
            groups: [
              { id: "to_do", name: "To-do", optionIds: [TODO] },
              { id: "in_progress", name: "In progress", optionIds: [DOING] },
              { id: "complete", name: "Complete", optionIds: [DONE] },
            ],
          },
        },
        position: "a1",
        version: 1,
      },
      { collectionId: C, def: { v: 1, id: TAG, name: "Tag", type: "select", config: { options: [{ id: RED, name: "Red", color: "red" }] } }, position: "a2", version: 1 },
    ],
    views: [
      {
        collectionId: C,
        hostPageId: null,
        config: {
          v: 1,
          id: V,
          name: "Table",
          type: "table",
          visible: [TITLE, STAGE, TAG],
          widths: {},
          sorts: [],
          quickFilters: [{ id: uid(60), propertyId: STAGE, operator: "enum_is" }],
          filter: {
            type: "group",
            operator: "and",
            filters: [{ type: "property", propertyId: rule.propertyId, operator: rule.operator, value: { type: "option", optionId: rule.optionId } }],
          },
        },
        position: "a0",
        version: 1,
      },
    ],
  });
}

async function load(rule: Parameters<typeof bundle>[0]): Promise<void> {
  configureApi({ fetch: vi.fn() });
  vi.spyOn(api().accounts, "indexFor").mockReturnValue(1);
  vi.spyOn(databaseApi, "fetchBundle").mockResolvedValue(bundle(rule));
  vi.spyOn(databaseApi, "fetchAllRows").mockResolvedValue({ rows: [], truncated: false });
  databaseActions.bind({ userId: USER, workspaceId: WS });
  await databaseActions.loadCollection(C, { viewId: V });
}

const headings = (): string[] => [...document.querySelectorAll(".menu-heading")].map((h) => h.textContent ?? "");

afterEach(() => {
  clearRuleFocus();
  vi.restoreAllMocks();
  databaseActions.bind(null);
});

describe("filter rule value picker", () => {
  beforeEach(async () => {
    await load({ propertyId: STAGE, operator: "status_is", optionId: TODO });
  });

  it("lists a status's options under their group headings", () => {
    render(<RuleTree dbRef={DB_REF} />);
    fireEvent.click(screen.getByRole("button", { name: "Option" }));
    expect(headings()).toEqual(["To-do", "In progress", "Complete"]);
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Idea", "Building", "Shipped"]);
  });
});

describe("filter rule value picker on a select", () => {
  beforeEach(async () => {
    await load({ propertyId: TAG, operator: "enum_is", optionId: RED });
  });

  it("stays a flat list", () => {
    render(<RuleTree dbRef={DB_REF} />);
    fireEvent.click(screen.getByRole("button", { name: "Option" }));
    expect(headings()).toEqual([]);
  });
});

describe("quick filter chip", () => {
  beforeEach(async () => {
    await load({ propertyId: STAGE, operator: "status_is", optionId: TODO });
  });

  it("shows a status's options under group headings", () => {
    render(<QuickChip dbRef={DB_REF} />);
    fireEvent.click(screen.getByRole("button", { name: /^Stage/ }));
    expect(headings().slice(1)).toEqual(["To-do", "In progress", "Complete"]);
  });
});
