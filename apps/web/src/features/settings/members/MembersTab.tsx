import { useEffect } from "react";
import type { ReactElement } from "react";
import type { UserId, WorkspaceRole } from "@tn/core/contracts";
import { assignableInviteRoles } from "@tn/core/domain";
import { Skeleton } from "../../../common/ui/Skeleton.tsx";
import { requestCreateWorkspace, useAccount, useAccountStore } from "../../account/index.ts";
import { OfflineNotice } from "../OfflineNotice.tsx";
import { isOfflineLoad, settingsErrorText } from "../offlineError.ts";
import { SettingsBanner } from "../SettingRow.tsx";
import { afterWorkspaceLost } from "../workspace/workspaceLost.ts";
import { MemberRow } from "./components/MemberRow.tsx";
import { PendingInvites } from "./components/PendingInvites.tsx";
import { membersStore } from "./store.ts";
import { useMembersStore } from "./useStore.ts";
import "./MembersTab.css";

/** A failed action (role change, removal, invite), until dismissed. */
function ActionError({ message, onDismiss }: { message: string | null; onDismiss: () => void }) {
  if (message === null) return null;
  return (
    <div className="members-tab__toast" role="alert">
      <span>{settingsErrorText(message)}</span>
      <button type="button" className="settings-btn" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}

function LoadError({ message }: { message: string | null }): ReactElement | null {
  if (message === null) return null;
  return <SettingsBanner onRetry={() => void membersStore.actions.load()}>{settingsErrorText(message)}</SettingsBanner>;
}

function PersonalNote(): ReactElement {
  return (
    <div className="members-tab__personal">
      <p>Your personal workspace is just for you.</p>
      <button type="button" className="settings-btn" onClick={requestCreateWorkspace}>
        Create workspace
      </button>
    </div>
  );
}

/** Settings → Members tab: workspace member list, role editing, removal/leave, and invitations. */
export function MembersTab(): ReactElement {
  const { accountIndex, userId, workspace } = useAccount();
  const isPersonal = useAccountStore((s) => s.workspace?.workspace.kind === "personal");
  const members = useMembersStore((s) => s.members);
  const invitations = useMembersStore((s) => s.invitations);
  const loading = useMembersStore((s) => s.loading);
  const pendingUsers = useMembersStore((s) => s.pendingUsers);
  const pendingInvites = useMembersStore((s) => s.pendingInvites);
  const error = useMembersStore((s) => s.error);
  const toast = useMembersStore((s) => s.toast);

  useEffect(() => {
    const ctx = { account: accountIndex, userId, workspaceId: workspace.id };
    membersStore.actions.setContext(ctx);
    void membersStore.actions.load(ctx);
  }, [accountIndex, userId, workspace.id]);

  const self = members.find((m) => m.userId === userId);
  const actorRole: WorkspaceRole = self?.role ?? "member";
  // A personal workspace has exactly one member, its owner: it is never invited into.
  const canManageInvites = !isPersonal && assignableInviteRoles(actorRole).length > 0;

  const handleRemove = async (targetUserId: UserId): Promise<void> => {
    const ok = await membersStore.actions.removeMember(targetUserId);
    if (ok && targetUserId === userId) afterWorkspaceLost(userId, workspace.id);
  };

  if (isOfflineLoad(error)) {
    return (
      <div className="members-tab">
        <OfflineNotice onRetry={() => void membersStore.actions.load()} />
      </div>
    );
  }

  return (
    <div className="members-tab">
      <LoadError message={error} />
      {isPersonal && <PersonalNote />}
      <ActionError message={toast} onDismiss={() => membersStore.actions.clearToast()} />

      {loading && members.length === 0 ? (
        <Skeleton label="Loading members" />
      ) : (
        <ul className="members-tab__list">
          {members.map((member) => (
            <MemberRow
              key={member.userId}
              member={member}
              actorRole={actorRole}
              isSelf={member.userId === userId}
              pending={pendingUsers.includes(member.userId)}
              onChangeRole={(uid, role) => void membersStore.actions.changeRole(uid, role)}
              onRemove={(uid) => void handleRemove(uid)}
            />
          ))}
        </ul>
      )}

      {canManageInvites && (
        <PendingInvites
          invitations={invitations}
          pendingInvites={pendingInvites}
          onGetLink={(id) => membersStore.actions.getInviteLink(id)}
          onRevoke={(id) => void membersStore.actions.revokeInvitation(id)}
        />
      )}

    </div>
  );
}
