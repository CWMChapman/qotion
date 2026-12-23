import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { ApiError } from "../../../common/api/index.ts";
import { ConfirmDialog } from "../../../common/ui/index.ts";
import { useAccount, useAccountStore } from "../../account/index.ts";
import { useOfflineStore } from "../../offline/index.ts";
import { membersStore } from "../members/store.ts";
import { useMembersStore } from "../members/useStore.ts";
import { SettingsGroup, SettingRow } from "../SettingRow.tsx";
import { workspaceApi } from "./api.ts";
import { DeleteWorkspaceDialog } from "./DeleteWorkspaceDialog.tsx";
import { afterWorkspaceLost } from "./workspaceLost.ts";
import "./DangerZone.css";

const SOLE_OWNER_REASON = "Make someone else an owner first";

function actionError(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "Request failed";
}

interface DangerRowsProps {
  busy: boolean;
  online: boolean;
  isOwner: boolean;
  soleOwner: boolean;
  onLeave: () => void;
  onDelete: () => void;
}

/** The Notion "Danger zone" layout: label + one-line description left, red button right. */
function DangerRows({ busy, online, isOwner, soleOwner, onLeave, onDelete }: DangerRowsProps): ReactElement {
  return (
    <SettingsGroup title="Danger zone">
      <SettingRow
        label="Leave workspace"
        description={
          soleOwner
            ? "You're the only owner. Make someone else an owner first."
            : "Remove yourself from this workspace. You lose access to its pages and files."
        }
      >
        <button
          type="button"
          className="settings-btn danger-zone__btn"
          disabled={busy || !online || soleOwner}
          title={soleOwner ? SOLE_OWNER_REASON : undefined}
          onClick={onLeave}
        >
          Leave workspace
        </button>
      </SettingRow>
      {isOwner && (
        <SettingRow
          label="Delete workspace"
          description="Delete this workspace for everyone. Members lose access now; its pages and files are erased after 30 days."
        >
          <button type="button" className="settings-btn danger-zone__btn" disabled={busy || !online} onClick={onDelete}>
            Delete workspace
          </button>
        </SettingRow>
      )}
    </SettingsGroup>
  );
}

/**
 * Settings → General's last section: Leave and Delete. Personal workspaces have neither; only owners may delete,
 * and a sole owner cannot leave until another owner exists.
 */
export function DangerZone(): ReactElement | null {
  const { accountIndex, userId, workspace } = useAccount();
  const summary = useAccountStore((s) => s.workspace?.workspace ?? null);
  const online = useOfflineStore((s) => s.online);
  const members = useMembersStore((s) => s.members);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctx = { account: accountIndex, userId, workspaceId: workspace.id };
    membersStore.actions.setContext(ctx);
    void membersStore.actions.load(ctx);
  }, [accountIndex, userId, workspace.id]);

  if (summary === null || summary.kind !== "shared") return null;

  const owners = members.filter((member) => member.role === "owner").length;
  const isOwner = summary.role === "owner";
  const soleOwner = isOwner && owners <= 1;
  const ctx = { account: accountIndex, userId, workspaceId: workspace.id };

  async function handleLeave(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await workspaceApi.leaveWorkspace(ctx);
      afterWorkspaceLost(userId, workspace.id);
    } catch (err) {
      setError(actionError(err));
    } finally {
      setBusy(false);
      setConfirmLeave(false);
    }
  }

  async function handleDelete(confirmName: string): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await workspaceApi.deleteWorkspace(ctx, { confirmName });
      setDeleting(false);
      afterWorkspaceLost(userId, workspace.id);
    } catch (err) {
      // The dialog stays open so its error shows next to the name the user typed.
      setError(actionError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DangerRows
        busy={busy}
        online={online}
        isOwner={isOwner}
        soleOwner={soleOwner}
        onLeave={() => setConfirmLeave(true)}
        onDelete={() => setDeleting(true)}
      />
      {error !== null && !deleting && (
        <p className="danger-zone__error" role="alert">
          {error}
        </p>
      )}
      {confirmLeave && (
        <ConfirmDialog
          title={`Leave ${workspace.name}?`}
          description="You lose access to its pages and files. You can join again only with a new invitation."
          confirmLabel="Leave"
          danger
          onCancel={() => setConfirmLeave(false)}
          onConfirm={() => void handleLeave()}
        />
      )}
      {deleting && (
        <DeleteWorkspaceDialog
          name={workspace.name}
          busy={busy}
          error={error}
          onCancel={() => {
            setDeleting(false);
            setError(null);
          }}
          onConfirm={(confirmName) => void handleDelete(confirmName)}
        />
      )}
    </>
  );
}
