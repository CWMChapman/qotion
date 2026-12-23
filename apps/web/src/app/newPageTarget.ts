import type { TeamId } from "@tn/core/contracts";

/** Minimal team shape needed to pick a destination; both `TeamRef` and `TeamSummary` satisfy it. */
export interface NewPageTeamCandidate {
  id: TeamId;
  kind: string;
  isDefault?: boolean;
}

export interface NewPageTeamInput {
  sidebarTeams: readonly NewPageTeamCandidate[];
  workspaceTeams: readonly NewPageTeamCandidate[];
  currentTeamId?: TeamId;
}

/**
 * Notion behaviour: a new page lands in the teamspace of the open page when it is a teamspace,
 * otherwise in the user's Private section (personal team), falling back to the default team.
 */
export function chooseNewPageTeamId(input: NewPageTeamInput): TeamId | null {
  const { sidebarTeams, workspaceTeams, currentTeamId } = input;
  const find = (id: TeamId): NewPageTeamCandidate | undefined =>
    sidebarTeams.find((t) => t.id === id) ?? workspaceTeams.find((t) => t.id === id);

  const current = currentTeamId === undefined ? undefined : find(currentTeamId);
  if (current !== undefined && current.kind !== "personal") return current.id;

  const personal =
    sidebarTeams.find((t) => t.kind === "personal") ?? workspaceTeams.find((t) => t.kind === "personal");
  if (personal !== undefined) return personal.id;

  return workspaceTeams.find((t) => t.isDefault)?.id ?? sidebarTeams[0]?.id ?? workspaceTeams[0]?.id ?? null;
}
