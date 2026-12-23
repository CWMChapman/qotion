// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TeamListItem } from "@tn/core/contracts";
import * as realtime from "../../../common/realtime/index.ts";
import { navigate } from "../../../common/routing/index.ts";
import { setupDom } from "../../../test/dom.ts";
import { teamsApi } from "./api.ts";
import { TeamsTab } from "./TeamsTab.tsx";

setupDom();

vi.mock("../../account/index.ts", () => {
  const active = {
    accountIndex: 0,
    userId: "01950000-0000-7000-8000-000000000001",
    workspace: { id: "01950000-0000-7000-8000-000000000010", slug: "x", name: "Design" },
  };
  return { useAccount: () => active };
});

describe("TeamsTab", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("a failed create over an empty list keeps the empty state and offers Dismiss", async () => {
    vi.spyOn(teamsApi, "listTeams").mockResolvedValue([]);
    vi.spyOn(teamsApi, "listWorkspaceMembers").mockResolvedValue([]);
    vi.spyOn(teamsApi, "createTeam").mockRejectedValue(new Error("Name taken"));
    render(<TeamsTab />);
    await act(async () => {}); // let the empty list load
    fireEvent.click(screen.getByRole("button", { name: "New teamspace" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Ops" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByRole("button", { name: "Dismiss" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.getByText("No teamspaces yet.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "New teamspace" })).toBeTruthy();
  });

  it("a ?team= link brings the linked team's join requests into view, not the open team's", async () => {
    const closed = (id: string, name: string) =>
      ({ id, name, icon: null, kind: "standard", visibility: "closed", myRole: "owner", memberCount: 1, requested: false }) as unknown as TeamListItem;
    const x = closed("01950000-0000-7000-8000-0000000000a1", "Xray");
    const y = closed("01950000-0000-7000-8000-0000000000b2", "Yankee");
    vi.spyOn(teamsApi, "listTeams").mockResolvedValue([x, y]);
    vi.spyOn(teamsApi, "listWorkspaceMembers").mockResolvedValue([]);
    vi.spyOn(teamsApi, "listTeamMembers").mockResolvedValue([]);
    vi.spyOn(teamsApi, "listJoinRequests").mockResolvedValue([]);
    const revealedIn: (string | undefined)[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      revealedIn.push(this.closest(".teams__detail")?.querySelector("h3")?.textContent ?? undefined);
    };
    render(<TeamsTab />);
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: /Xray/ }));
    await act(async () => {});
    await act(async () => navigate(`/settings/teams?team=${y.id}`));
    expect(revealedIn).toEqual(["Yankee"]);
  });

  it("re-reads the list without a skeleton when the socket reports changed access", async () => {
    let reset = (): void => undefined;
    vi.spyOn(realtime, "getSocket").mockReturnValue({
      onReset: (listener: () => void) => {
        reset = listener;
        return () => undefined;
      },
    } as unknown as realtime.Socket);
    const team = (requested: boolean) =>
      ({ id: "01950000-0000-7000-8000-0000000000c3", name: "Vault", icon: null, kind: "team", visibility: "closed", myRole: null, memberCount: 1, requested }) as unknown as TeamListItem;
    const list = vi.spyOn(teamsApi, "listTeams").mockResolvedValue([team(true)]);
    vi.spyOn(teamsApi, "listWorkspaceMembers").mockResolvedValue([]);
    render(<TeamsTab />);
    expect(await screen.findByText("Requested")).toBeTruthy();
    list.mockResolvedValue([team(false)]);
    await act(async () => reset());
    expect(screen.getByRole("button", { name: "Request to join" })).toBeTruthy();
  });
});
