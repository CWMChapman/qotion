import { useState, type FormEvent, type ReactElement } from "react";
import type { Member, TeamMember, TeamRole, UserId } from "@tn/core/contracts";

interface TeamMembersProps {
  members: readonly TeamMember[];
  workspaceMembers: readonly Member[];
  currentUserId: UserId;
  canManage: boolean;
  onAdd: (userId: UserId, role: TeamRole) => Promise<void>;
  onChangeRole: (userId: UserId, role: TeamRole) => Promise<void>;
  onRemove: (userId: UserId) => Promise<void>;
}

function parseTeamRole(raw: string): TeamRole {
  return raw === "owner" ? "owner" : "member";
}

/** Teamspace members list with add, role-change, remove, and self-leave controls. */
export function TeamMembers({
  members,
  workspaceMembers,
  currentUserId,
  canManage,
  onAdd,
  onChangeRole,
  onRemove,
}: TeamMembersProps): ReactElement {
  const [selectedUserId, setSelectedUserId] = useState<string>("");
  const [newRole, setNewRole] = useState<TeamRole>("member");
  const memberIds = new Set(members.map((m) => m.userId));
  const candidates = workspaceMembers.filter((m) => !memberIds.has(m.userId));
  const activeCandidate = candidates.find((c) => c.userId === selectedUserId) ?? candidates[0];

  function handleAdd(e: FormEvent<HTMLFormElement>): void {
    e.preventDefault();
    if (activeCandidate === undefined) return;
    void onAdd(activeCandidate.userId, newRole).then(() => setSelectedUserId(""));
  }

  return (
    <section className="team-members">
      <h3 className="team-members__heading">Members</h3>

      {canManage && candidates.length > 0 && (
        <form className="team-members__add" onSubmit={handleAdd}>
          <select
            aria-label="Workspace member"
            className="team-members__select"
            value={activeCandidate?.userId ?? ""}
            onChange={(e) => setSelectedUserId(e.target.value)}
          >
            {candidates.map((candidate) => (
              <option key={candidate.userId} value={candidate.userId}>
                {candidate.name} ({candidate.email})
              </option>
            ))}
          </select>
          <select
            aria-label="New member role"
            className="team-members__select"
            value={newRole}
            onChange={(e) => setNewRole(parseTeamRole(e.target.value))}
          >
            <option value="member">Member</option>
            <option value="owner">Owner</option>
          </select>
          <button type="submit" className="team-members__btn team-members__btn--primary">
            Add
          </button>
        </form>
      )}

      {members.length === 0 ? (
        <p className="team-members__empty">No members yet.</p>
      ) : (
        <ul className="team-members__list">
          {members.map((member) => {
            const isSelf = member.userId === currentUserId;
            return (
              <li key={member.userId} className="team-members__row">
                <span className="team-members__name">
                  {member.name}
                  {isSelf ? " (you)" : ""}
                </span>
                <div className="team-members__controls">
                  {canManage ? (
                    <select
                      aria-label={`Role for ${member.name}`}
                      className="team-members__select"
                      value={member.role}
                      onChange={(e) => void onChangeRole(member.userId, parseTeamRole(e.target.value))}
                    >
                      <option value="member">Member</option>
                      <option value="owner">Owner</option>
                    </select>
                  ) : (
                    <span className="team-members__role">{member.role}</span>
                  )}
                  {(canManage || isSelf) && (
                    <button type="button" className="team-members__btn" onClick={() => void onRemove(member.userId)}>
                      {isSelf ? "Leave" : "Remove"}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
