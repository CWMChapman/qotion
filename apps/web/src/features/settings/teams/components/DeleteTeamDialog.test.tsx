// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TeamId, type TeamListItem } from "@tn/core/contracts";
import { setupDom } from "../../../../test/dom.ts";
import { DeleteTeamDialog } from "./DeleteTeamDialog.tsx";
import { teamsActions } from "../store.ts";

setupDom();

const USER = "01950000-0000-7000-8000-000000000001";
const WS = "01950000-0000-7000-8000-000000000010";
const DESIGN = TeamId.parse("01950000-0000-7000-8000-000000000021");
const GENERAL = TeamId.parse("01950000-0000-7000-8000-000000000022");
const OPS = TeamId.parse("01950000-0000-7000-8000-000000000023");
const PRIVATE = TeamId.parse("01950000-0000-7000-8000-000000000024");

const mocks = vi.hoisted(() => {
  const teams: TeamListItem[] = [];
  return { teams };
});

vi.mock("../../../account/index.ts", () => ({
  useAccount: () => ({ accountIndex: 0, userId: USER, workspace: { id: WS } }),
}));

vi.mock("../store.ts", () => ({
  teamsActions: {
    setContext: vi.fn(),
    load: vi.fn(async () => undefined),
    refresh: vi.fn(async () => undefined),
    removeTeam: vi.fn(async () => undefined),
  },
  teamsStore: { getState: () => ({ teams: mocks.teams }) },
}));

vi.mock("../useStore.ts", () => ({
  useTeamsStore: (select: (s: { teams: TeamListItem[]; loading: boolean }) => unknown) =>
    select({ teams: mocks.teams, loading: false }),
}));

function team(id: TeamId, name: string, overrides: Partial<TeamListItem> = {}): TeamListItem {
  return {
    id,
    name,
    icon: null,
    visibility: "open",
    kind: "team",
    memberCount: 1,
    myRole: "owner",
    requested: false,
    ...overrides,
  };
}

describe("DeleteTeamDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.teams = [
      team(DESIGN, "Design"),
      team(GENERAL, "General", { isDefault: true }),
      team(OPS, "Ops"),
      team(PRIVATE, "Private", { kind: "personal" }),
    ];
  });

  it("moves the pages to Trash by default", async () => {
    const onClose = vi.fn();
    render(<DeleteTeamDialog team={{ id: DESIGN, name: "Design" }} onClose={onClose} />);
    expect(screen.getByRole("dialog", { name: "Delete Design?" })).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>("radio", { name: "Move pages to Trash" }).checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Delete teamspace" }));

    await waitFor(() => expect(teamsActions.removeTeam).toHaveBeenCalledWith(DESIGN, { pages: "trash" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("offers other non-personal teamspaces and warns about a wider audience", async () => {
    render(<DeleteTeamDialog team={{ id: DESIGN, name: "Design" }} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("radio", { name: "Move pages to another teamspace" }));

    const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "Target teamspace" });
    expect([...select.options].map((o) => o.textContent)).toEqual(["General", "Ops"]);
    expect(screen.getByText("Pages moved to another teamspace can be seen by more people.")).toBeTruthy();

    fireEvent.change(select, { target: { value: OPS } });
    fireEvent.click(screen.getByRole("button", { name: "Delete teamspace" }));

    await waitFor(() =>
      expect(teamsActions.removeTeam).toHaveBeenCalledWith(DESIGN, { pages: "move", targetTeamId: OPS }),
    );
  });

  it("refuses the default teamspace", () => {
    render(<DeleteTeamDialog team={{ id: GENERAL, name: "General" }} onClose={vi.fn()} />);
    expect(screen.getByText("The default teamspace can't be deleted.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete teamspace" })).toBeNull();
  });

  it("shows the server's refusal", async () => {
    vi.mocked(teamsActions.removeTeam).mockRejectedValueOnce(new Error("You cannot delete this teamspace."));
    render(<DeleteTeamDialog team={{ id: DESIGN, name: "Design" }} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete teamspace" }));
    expect((await screen.findByRole("alert")).textContent).toContain("You cannot delete this teamspace.");
  });
});
