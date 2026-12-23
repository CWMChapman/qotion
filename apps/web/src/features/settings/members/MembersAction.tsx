import { useState, type ReactElement } from "react";
import type { WorkspaceRole } from "@tn/core/contracts";
import { assignableInviteRoles } from "@tn/core/domain";
import { useAccount, useAccountStore } from "../../account/index.ts";
import { isOfflineLoad } from "../offlineError.ts";
import { InviteDialog } from "./components/InviteDialog.tsx";
import { membersStore } from "./store.ts";
import { useMembersStore } from "./useStore.ts";

/** The Members section's header action: Invite, in a team workspace, for roles that may invite. */
export function MembersAction(): ReactElement | null {
  const { userId } = useAccount();
  const isPersonal = useAccountStore((s) => s.workspace?.workspace.kind === "personal");
  const members = useMembersStore((s) => s.members);
  const teams = useMembersStore((s) => s.teams);
  const loading = useMembersStore((s) => s.loading);
  const offline = useMembersStore((s) => isOfflineLoad(s.error));
  const [inviteOpen, setInviteOpen] = useState(false);

  const actorRole: WorkspaceRole = members.find((m) => m.userId === userId)?.role ?? "member";
  // A personal workspace has exactly one member, its owner: it is never invited into.
  if (isPersonal || offline || assignableInviteRoles(actorRole).length === 0) return null;

  return (
    <>
      <button
        type="button"
        className="settings-btn settings-btn--primary settings-section__action members-tab__invite-btn"
        aria-label="Invite member"
        disabled={loading}
        onClick={() => setInviteOpen(true)}
      >
        Invite
      </button>
      {inviteOpen && (
        <InviteDialog
          actorRole={actorRole}
          teams={teams}
          onInvite={(input) => membersStore.actions.createInvitation(input)}
          onClose={() => setInviteOpen(false)}
        />
      )}
    </>
  );
}
