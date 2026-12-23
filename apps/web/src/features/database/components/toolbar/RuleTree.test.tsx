// @vitest-environment jsdom
import {
  type CollectionBundle,
  CollectionBundle as CollectionBundleSchema,
  type CollectionId,
  type OptionId,
  type PropertyId,
  type UserId,
  type ViewId,
  type WorkspaceId,
  parseViewConfig,
  serializeViewConfig,
} from "@tn/core/contracts";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { configureApi, api } from "../../../../common/api/index.ts";
import { databaseApi } from "../../api.ts";
import { databaseActions } from "../../store.ts";
import { RuleTree } from "./RuleTree.tsx";
import { clearRuleFocus } from "./ruleHelpers.ts";

setupDom();

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const WS = uid(1) as WorkspaceId;
const USER = uid(2) as UserId;
const TEAM = uid(4);
const C = uid(10) as CollectionId;
const TITLE = uid(20) as PropertyId;
const TAG = uid(21) as PropertyId;
const OA = uid(30) as OptionId;
const V = uid(40) as ViewId;
const AT = "2026-12-09T10:00:00.000Z";
const DB_REF = { collectionId: C, viewId: V };

/** Four nested groups, so the innermost group sits at the maximum depth. */
const DEEP_FILTER = {
  type: "group",
  operator: "and",
  filters: [
    {
      type: "group",
      operator: "or",
      filters: [
        {
          type: "group",
          operator: "and",
          filters: [
            {
              type: "group",
              operator: "or",
              filters: [{ type: "property", propertyId: TAG, operator: "enum_is", value: { type: "option", optionId: OA } }],
            },
          ],
        },
      ],
    },
  ],
};

function bundleWithFilter(): CollectionBundle {
  return CollectionBundleSchema.parse({
    collection: { id: C, workspaceId: WS, teamId: TEAM, title: "Tasks", description: "", isInline: false, parentPageId: null, version: 1, createdAt: AT, updatedAt: AT },
    properties: [
      { collectionId: C, def: { v: 1, id: TITLE, name: "Name", type: "title", config: {} }, position: "a0", version: 1 },
      {
        collectionId: C,
        def: { v: 1, id: TAG, name: "Tag", type: "select", config: { options: [{ id: OA, name: "A", color: "blue" }] } },
        position: "a1",
        version: 1,
      },
    ],
    views: [
      {
        collectionId: C,
        hostPageId: null,
        config: { v: 1, id: V, name: "Table", type: "table", visible: [TITLE, TAG], widths: {}, sorts: [], quickFilters: [], filter: DEEP_FILTER },
        position: "a0",
        version: 1,
      },
    ],
  });
}

async function loadView(): Promise<void> {
  configureApi({ fetch: vi.fn() });
  vi.spyOn(api().accounts, "indexFor").mockReturnValue(1);
  vi.spyOn(databaseApi, "fetchBundle").mockResolvedValue(bundleWithFilter());
  vi.spyOn(databaseApi, "fetchAllRows").mockResolvedValue({ rows: [], truncated: false });
  databaseActions.bind({ userId: USER, workspaceId: WS });
  await databaseActions.loadCollection(C, { viewId: V });
}

describe("RuleTree", () => {
  beforeEach(async () => {
    await loadView();
  });

  afterEach(() => {
    clearRuleFocus();
    vi.restoreAllMocks();
    databaseActions.bind(null);
  });

  it("disables Add group at the maximum depth, and only there", () => {
    render(<RuleTree dbRef={DB_REF} />);
    // Groups render inner-first in the DOM: the depth-4 group's buttons come first.
    const addGroup = screen.getAllByRole("button", { name: "+ Add group" });
    expect(addGroup.map((b) => (b as HTMLButtonElement).disabled)).toEqual([true, false, false, false]);
  });

  it("saves an added rule as a config the reader accepts", () => {
    const update = vi.spyOn(databaseActions, "updateView").mockImplementation(() => undefined);
    render(<RuleTree dbRef={DB_REF} />);
    // The root's own "Add rule" is the last one in the DOM (its children render before its actions).
    const addRule = screen.getAllByRole("button", { name: "+ Add rule" });
    fireEvent.click(addRule[addRule.length - 1] as HTMLElement);
    expect(update).toHaveBeenCalledTimes(1);
    const [viewId, change] = update.mock.calls[0] ?? [];
    expect(viewId).toBe(V);
    const next = change?.(parseViewConfig(bundleWithFilter().views[0]?.config));
    expect(next).toBeDefined();
    const reread = parseViewConfig(serializeViewConfig(next as NonNullable<typeof next>));
    expect(reread.filter?.filters).toHaveLength(2);
  });

  it("does not let hidden rules on a deleted property use up the cap", async () => {
    const rule = (propertyId: string) => ({ type: "property", propertyId, operator: "enum_is", value: { type: "option", optionId: OA } });
    const bundle = bundleWithFilter();
    const [view] = bundle.views;
    const filter = { type: "group", operator: "and", filters: [...Array.from({ length: 49 }, () => rule(uid(99))), rule(TAG)] };
    vi.spyOn(databaseApi, "fetchBundle").mockResolvedValue(
      CollectionBundleSchema.parse({ ...bundle, views: [{ ...view, config: { ...view?.config, filter } }] }),
    );
    vi.spyOn(databaseApi, "putView").mockImplementation(() => new Promise<never>(() => undefined));
    databaseActions.bind(null);
    databaseActions.bind({ userId: USER, workspaceId: WS });
    await databaseActions.loadCollection(C, { viewId: V });
    render(<RuleTree dbRef={DB_REF} />);
    fireEvent.click(screen.getByRole("button", { name: "+ Add rule" }));
    expect(screen.getAllByRole("button", { name: "Remove rule" })).toHaveLength(2);
  });
});
