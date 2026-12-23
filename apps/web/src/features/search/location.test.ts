import { PageId, TeamId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { pageFacts, type PageIndex } from "./location.ts";

const TEAM = TeamId.parse("01950000-0000-7000-8000-000000000020");
const ROOT = PageId.parse("01950000-0000-7000-8000-000000000030");
const CHILD = PageId.parse("01950000-0000-7000-8000-000000000031");

const index: PageIndex = {
  teams: [{ id: TEAM, name: "General", visibility: "open", kind: "team" }],
  pages: {
    [ROOT]: { teamId: TEAM, parentType: "team", parentPageId: null, title: "Event Planner", icon: null },
    [CHILD]: { teamId: TEAM, parentType: "page", parentPageId: ROOT, title: "Summary", icon: null },
  },
  databaseIds: { [ROOT]: true },
};

describe("pageFacts", () => {
  it("builds the location from the teamspace and parents, and marks databases", () => {
    expect(pageFacts(index, CHILD)).toMatchObject({ path: "General / Event Planner", isDatabase: false });
    expect(pageFacts(index, ROOT)).toMatchObject({ title: "Event Planner", path: "General", isDatabase: true });
  });

  it("knows nothing about a page outside the index", () => {
    expect(pageFacts(index, "01950000-0000-7000-8000-000000000099")).toMatchObject({ title: null, path: null });
  });
});
