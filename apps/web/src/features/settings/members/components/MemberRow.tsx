import { useState, type ReactElement } from "react";
import type { Member, UserId, WorkspaceRole } from "@tn/core/contracts";
import { canSetRole } from "@tn/core/domain";
import { ConfirmDialog } from "../../../../common/ui/index.ts";
import { useAccountStore } from "../../../account/index.ts";
import { Avatar } from "../../account/Avatar.tsx";
import { useMembersStore } from "../useStore.ts";

const ALL_ROLES: readonly WorkspaceRole[] = ["owner", "admin", "member"];

const ROLE_LABELS: Readonly<Record<WorkspaceRole, string>> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
};

export interface MemberRowProps {
  member: Member;
  actorRole: WorkspaceRole;
  isSelf: boolean;
  pending: boolean;
  onChangeRole: (userId: UserId, role: WorkspaceRole) => void;
  onRemove: (userId: UserId) => void;
}

function assignableRolesFor(actorRole: WorkspaceRole, targetRole: WorkspaceRole): WorkspaceRole[] {
  return ALL_ROLES.filter((role) => role === targetRole || canSetRole(actorRole, targetRole, role));
}

function canEditTargetRole(actorRole: WorkspaceRole, targetRole: WorkspaceRole): boolean {
  return ALL_ROLES.some((role) => role !== targetRole && canSetRole(actorRole, targetRole, role));
}

function canRemoveMember(actorRole: WorkspaceRole, targetRole: WorkspaceRole, isSelf: boolean): boolean {
  if (isSelf) return false;
  if (actorRole === "owner") return true;
  return actorRole === "admin" && targetRole !== "owner";
}

function toWorkspaceRole(value: string): WorkspaceRole | null {
  if (value === "owner" || value === "admin" || value === "member") return value;
  return null;
}

/** A personal workspace cannot be left, and a shared one needs another owner first. */
function LeaveButton({ pending, lastOwner, onClick }: { pending: boolean; lastOwner: boolean; onClick: () => void }) {
  const isPersonal = useAccountStore((s) => s.workspace?.workspace.kind === "personal");
  if (isPersonal) return null;
  return (
    <button
      type="button"
      className="btn-ghost members-tab__danger-btn"
      disabled={pending || lastOwner}
      title={lastOwner ? "Make someone else an owner first" : undefined}
      onClick={onClick}
    >
      Leave workspace
    </button>
  );
}

/** Single row in the workspace members list with role selector and remove/leave action. */
export function MemberRow({
  member,
  actorRole,
  isSelf,
  pending,
  onChangeRole,
  onRemove,
}: MemberRowProps): ReactElement {
  const ownerCount = useMembersStore((s) => s.members.filter((m) => m.role === "owner").length);
  const lastOwner = isSelf && member.role === "owner" && ownerCount === 1;
  const editable = !lastOwner && canEditTargetRole(actorRole, member.role);
  const removable = canRemoveMember(actorRole, member.role, isSelf);
  const roles = assignableRolesFor(actorRole, member.role);
  const [confirming, setConfirming] = useState(false);

  return (
    <li className="members-tab__row">
      <div className="members-tab__identity">
        <Avatar name={member.name} image={member.image} className="members-tab__avatar" />
        <div className="members-tab__info">
          <span className="members-tab__name">
            {member.name}
            {isSelf && <span className="members-tab__self-tag"> (you)</span>}
          </span>
          <span className="members-tab__email">{member.email}</span>
        </div>
      </div>

      <div className="members-tab__controls">
        {editable ? (
          <select
            className="members-tab__role-select settings-select"
            aria-label={`Role for ${member.name}`}
            value={member.role}
            disabled={pending}
            onChange={(e) => {
              const next = toWorkspaceRole(e.target.value);
              if (next !== null) onChangeRole(member.userId, next);
            }}
          >
            {roles.map((role) => (
              <option key={role} value={role}>
                {ROLE_LABELS[role]}
              </option>
            ))}
          </select>
        ) : (
          <span className="members-tab__role-badge">{ROLE_LABELS[member.role]}</span>
        )}

        {isSelf && <LeaveButton pending={pending} lastOwner={lastOwner} onClick={() => setConfirming(true)} />}

        {removable && (
          <button
            type="button"
            className="btn-ghost members-tab__danger-btn"
            disabled={pending}
            aria-label={`Remove ${member.name}`}
            onClick={() => setConfirming(true)}
          >
            Remove
          </button>
        )}
      </div>
      {confirming && (
        <ConfirmDialog
          title={isSelf ? "Leave workspace?" : `Remove ${member.name}?`}
          description={
            isSelf
              ? "You will lose access to this workspace and its pages."
              : `${member.email} will lose access to this workspace.`
          }
          confirmLabel={isSelf ? "Leave" : "Remove"}
          danger
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            onRemove(member.userId);
          }}
        />
      )}
    </li>
  );
}
