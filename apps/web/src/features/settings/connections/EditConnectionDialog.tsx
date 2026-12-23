import { useId, useState, type FormEvent, type ReactElement } from "react";
import type { McpConnection, WorkspaceId } from "@tn/core/contracts";
import { DialogSheet, useSheetDialog } from "../../../common/ui/index.ts";
import { useAccountStore } from "../../account/index.ts";
import { connectionsStore } from "./store.ts";
import { useConnectionsStore } from "./useStore.ts";
import "./EditConnectionDialog.css";

interface EditConnectionDialogProps {
  connection: McpConnection;
  onClose: () => void;
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  return "Could not update the connection";
}

/**
 * Changes which workspaces an existing MCP connection may use. The consent id and its tokens stay; removed
 * workspaces stop working on the client's next tool call. At least one workspace must stay ticked.
 */
export function EditConnectionDialog({ connection, onClose }: EditConnectionDialogProps): ReactElement {
  const workspaces = useAccountStore((s) => s.workspaces);
  const pending = useConnectionsStore((s) => s.pendingIds.includes(connection.consentId));
  const [selected, setSelected] = useState<readonly WorkspaceId[]>(() =>
    connection.workspaces.map((workspace) => workspace.id),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();

  const busy = pending || saving;

  // `true` tells the sheet's Back handling that the dialog stayed open, so it keeps its history entry.
  const dismiss = (): true | void => (busy ? true : onClose());
  const { mobile, dialogRef } = useSheetDialog(dismiss);

  function toggle(id: WorkspaceId, checked: boolean): void {
    setSelected((current) => (checked ? [...current, id] : current.filter((value) => value !== id)));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy || selected.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      await connectionsStore.actions.updateConnection(connection.consentId, selected);
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  const content = (
    <form className={mobile ? undefined : "edit-connection__card"} onSubmit={(event) => void handleSubmit(event)}>
      <h2 id={titleId} className="edit-connection__title">
        Edit workspaces
      </h2>
      <p className="edit-connection__text">
        Choose the workspaces {connection.clientName} may use. Removing one stops it on the next tool call; the
        connection stays.
      </p>
      <fieldset className="edit-connection__list">
        {workspaces.map((workspace) => {
          const checked = selected.includes(workspace.id);
          return (
            <label key={workspace.id} className="edit-connection__option">
              <input
                type="checkbox"
                checked={checked}
                disabled={busy}
                onChange={(event) => toggle(workspace.id, event.target.checked)}
              />
              <span>{workspace.name}</span>
              {workspace.kind === "personal" && <span className="edit-connection__kind">Personal</span>}
            </label>
          );
        })}
      </fieldset>
      {selected.length === 0 && <p className="edit-connection__hint">Choose at least one workspace.</p>}
      {error !== null && (
        <p className="edit-connection__error" role="alert">
          {error}
        </p>
      )}
      <div className="edit-connection__actions dialog-sheet__actions">
        <button type="button" className="edit-connection__btn" onClick={dismiss} disabled={busy}>
          Cancel
        </button>
        <button
          type="submit"
          className="edit-connection__btn edit-connection__save"
          disabled={busy || selected.length === 0}
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );

  if (mobile) {
    return (
      <DialogSheet dialogRef={dialogRef} labelledBy={titleId} onDismiss={dismiss}>
        {content}
      </DialogSheet>
    );
  }
  return (
    <div
      ref={dialogRef}
      className="edit-connection__backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      {content}
    </div>
  );
}
