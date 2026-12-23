import { TeamId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { chooseNewPageTeamId } from "./newPageTarget.ts";

const PERSONAL = TeamId.parse("01950000-0000-7000-8000-000000000030");
const GENERAL = TeamId.parse("01950000-0000-7000-8000-000000000020");
const DESIGN = TeamId.parse("01950000-0000-7000-8000-000000000021");

const personal = { id: PERSONAL, kind: "personal" };
const general = { id: GENERAL, kind: "team", isDefault: true };
const design = { id: DESIGN, kind: "team" };

describe("chooseNewPageTeamId", () => {
  it("defaults to the personal team when no teamspace page is open", () => {
    expect(
      chooseNewPageTeamId({ sidebarTeams: [general, personal, design], workspaceTeams: [general, personal] }),
    ).toBe(PERSONAL);
  });

  it("uses the open page's teamspace", () => {
    expect(
      chooseNewPageTeamId({
        sidebarTeams: [general, personal, design],
        workspaceTeams: [general, personal],
        currentTeamId: DESIGN,
      }),
    ).toBe(DESIGN);
  });

  it("keeps Private when the open page is itself in Private", () => {
    expect(
      chooseNewPageTeamId({
        sidebarTeams: [general, personal],
        workspaceTeams: [general, personal],
        currentTeamId: PERSONAL,
      }),
    ).toBe(PERSONAL);
  });

  it("falls back to the default team when no personal team exists yet", () => {
    expect(chooseNewPageTeamId({ sidebarTeams: [], workspaceTeams: [general, design] })).toBe(GENERAL);
  });

  it("returns null when there is no team at all", () => {
    expect(chooseNewPageTeamId({ sidebarTeams: [], workspaceTeams: [] })).toBeNull();
  });
});
