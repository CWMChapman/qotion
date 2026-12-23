import type { ReactElement } from "react";
import type { TeamId } from "@tn/core/contracts";
import "./TeamSelect.css";

export interface TemplateTeam {
  id: TeamId;
  name: string;
}

interface TeamSelectProps {
  teams: readonly TemplateTeam[];
  teamId: TeamId | null;
  disabled?: boolean;
  onPick: (id: TeamId) => void;
}

/** "Add to": a choice, or plain text when there is only one team. */
export function TeamSelect({ teams, teamId, disabled = false, onPick }: TeamSelectProps): ReactElement | null {
  if (teams.length <= 1) return teams[0] === undefined ? null : <span className="team-select">Add to {teams[0].name}</span>;
  const pick = (value: string): void => {
    const team = teams.find(({ id }) => id === value);
    if (team !== undefined) onPick(team.id);
  };
  return (
    <label className="team-select">
      <span>Add to</span>
      <select value={teamId ?? undefined} disabled={disabled} onChange={(e) => pick(e.target.value)}>
        {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
      </select>
    </label>
  );
}
