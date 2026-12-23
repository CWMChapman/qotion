import type { ReactElement } from "react";
import type { TeamId, TeamListItem } from "@tn/core/contracts";
import { teamJoinOutcome } from "@tn/core/domain";
import { initialOf } from "../../../../common/text/initial.ts";

interface TeamRowProps {
  team: TeamListItem;
  selected: boolean;
  canManage: boolean;
  onSelect: (teamId: TeamId) => void;
  onEdit: (team: TeamListItem) => void;
  onDelete: (team: TeamListItem) => void;
  onJoin: (teamId: TeamId) => void;
}

function renderJoinAction(team: TeamListItem, onJoin: (teamId: TeamId) => void): ReactElement | null {
  if (team.myRole !== null) {
    return <span className="team-row__badge">{team.myRole === "owner" ? "Owner" : "Member"}</span>;
  }
  if (team.requested) {
    return (
      <button type="button" className="team-row__btn" disabled>
        Requested
      </button>
    );
  }
  const outcome = teamJoinOutcome(team.visibility);
  if (outcome === "deny") return null;
  const label = outcome === "join" ? "Join" : "Request to join";
  return (
    <button type="button" className="team-row__btn team-row__btn--primary" onClick={() => onJoin(team.id)}>
      {label}
    </button>
  );
}

/** Single teamspace row showing metadata, join/membership state, and manage actions. */
export function TeamRow({ team, selected, canManage, onSelect, onEdit, onDelete, onJoin }: TeamRowProps): ReactElement {
  const visibility = initialOf(team.visibility, "") + team.visibility.slice(1);
  const memberLabel = team.memberCount === 1 ? "1 member" : `${team.memberCount} members`;

  return (
    <li className={`team-row${selected ? " team-row--selected" : ""}`}>
      <button type="button" className="team-row__main" onClick={() => onSelect(team.id)}>
        <span className="team-row__icon" aria-hidden="true">
          {initialOf(team.name, "#")}
        </span>
        <span className="team-row__info">
          <span className="team-row__name" title={team.name}>{team.name}</span>
          <span className="team-row__meta">
            {memberLabel} · {visibility}
          </span>
        </span>
      </button>
      <div className="team-row__actions">
        {renderJoinAction(team, onJoin)}
        {canManage && (
          <button type="button" className="team-row__btn" onClick={() => onEdit(team)}>
            Edit
          </button>
        )}
        {canManage && team.isDefault !== true && team.kind !== "personal" && (
          <button type="button" className="team-row__btn team-row__btn--danger" onClick={() => onDelete(team)}>
            Delete
          </button>
        )}
      </div>
    </li>
  );
}
