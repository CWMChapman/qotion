import type { TeamRef } from "@tn/core/contracts";
import type { TrashEntry } from "./entries.ts";

/** Where a trashed page lived: its parent page, "Private", or the teamspace name. */
export function placeLabel(entry: TrashEntry, teams: readonly TeamRef[]): string {
  if (entry.parentTitle !== null) return `In ${entry.parentTitle === "" ? "Untitled" : entry.parentTitle}`;
  const team = teams.find((candidate) => candidate.id === entry.teamId);
  if (team === undefined) return "Teamspace";
  return team.kind === "personal" ? "Private" : team.name;
}
