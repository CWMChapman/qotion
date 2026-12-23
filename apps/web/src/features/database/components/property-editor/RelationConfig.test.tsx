// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { CollectionId, PropertyDef, PropertyId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import type { TargetState } from "../../relationApi.ts";
import { RelationTargetNote } from "./RelationConfig.tsx";

const target = vi.hoisted(() => ({ kind: "no_access" }));

vi.mock("../../relationApi.ts", () => ({ fetchTargetState: async () => ({ kind: target.kind }) }));
vi.mock("../../store.ts", () => ({
  databaseActions: { listCollections: async () => [] },
  databaseStore: { getState: () => ({ collections: {} }) },
}));

setupDom();

const def = PropertyDef.parse({
  v: 1,
  id: PropertyId.parse("01950000-0000-7000-8000-000000000001"),
  name: "Linked",
  type: "relation",
  config: { targetCollectionId: CollectionId.parse("01950000-0000-7000-8000-000000000002"), limit: "no_limit", pair: null },
});

describe("RelationTargetNote", () => {
  it.each<[TargetState["kind"], string]>([
    ["no_access", "Related to a database you can't access"],
    ["trashed", "Database in Trash"],
  ])("tells %s apart", async (kind, text) => {
    target.kind = kind;
    if (def.type !== "relation") throw new Error("not a relation");
    render(<RelationTargetNote def={def} />);
    expect(await screen.findByText(text)).toBeTruthy();
  });
});
