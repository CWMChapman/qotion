import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactElement } from "react";
import { createPortal } from "react-dom";
import { navigate } from "../../../common/routing/index.ts";
import { DialogSheet, useSheetDialog } from "../../../common/ui/index.ts";
import { onCreateWorkspaceRequest } from "./createWorkspaceRequest.ts";
import { switcherActions } from "./store.ts";
import { fieldErrors } from "../../../common/api/index.ts";
import "./AccountSwitcher.css";

export interface CreateWorkspaceDialogProps {
  open: boolean;
  accountIndex: number;
  onClose: () => void;
}

/** Feature-local dialog for creating a new shared workspace under the active account. */
export function CreateWorkspaceDialog({ open, accountIndex, onClose }: CreateWorkspaceDialogProps): ReactElement | null {
  const [requested, setRequested] = useState(false);
  useEffect(() => onCreateWorkspaceRequest(() => setRequested(true)), []);

  if (!open && !requested) return null;
  const close = (): void => {
    setRequested(false);
    onClose();
  };
  return <CreateWorkspaceForm accountIndex={accountIndex} onClose={close} />;
}

function CreateWorkspaceForm({ accountIndex, onClose }: Omit<CreateWorkspaceDialogProps, "open">): ReactElement {
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const inputId = useId();
  const errorId = useId();
  const [nameInvalid, setNameInvalid] = useState(false);

  // `true` tells the sheet's Back handling that the dialog stayed open, so it keeps its history entry.
  const handleClose = (): true | void => {
    if (submitting) return true;
    onClose();
  };
  const { mobile, dialogRef } = useSheetDialog(handleClose, inputRef);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed === "" || submitting) return;
    setSubmitting(true);
    setError(null);
    setNameInvalid(false);
    try {
      const workspace = await switcherActions.create(accountIndex, trimmed);
      onClose();
      navigate(`/u/${accountIndex}/w/${workspace.slug}`, { replace: true });
    } catch (err) {
      setNameInvalid(fieldErrors(err)["name"] !== undefined);
      setError(err instanceof Error ? err.message : "Could not create workspace");
    } finally {
      setSubmitting(false);
    }
  };

  const content = (
    <>
      <h2 id={titleId} className="create-ws-dialog__title">
        Create workspace
      </h2>
      <form className="create-ws-dialog__form" onSubmit={(e) => void handleSubmit(e)}>
        <label htmlFor={inputId} className="create-ws-dialog__label">
          Workspace name
          <input
            id={inputId}
            ref={inputRef}
            type="text"
            className="create-ws-dialog__input"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Acme Corp"
            aria-invalid={nameInvalid}
            aria-describedby={nameInvalid ? errorId : undefined}
            disabled={submitting}
          />
        </label>
        {error !== null && (
          <p className="create-ws-dialog__error" id={errorId} role="alert">
            {error}
          </p>
        )}
        <div className="create-ws-dialog__footer dialog-sheet__actions">
          <button
            type="button"
            className="create-ws-dialog__cancel"
            onClick={handleClose}
            disabled={submitting}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="create-ws-dialog__submit"
            disabled={submitting || name.trim() === ""}
          >
            {submitting ? "Creating…" : "Create"}
          </button>
        </div>
      </form>
    </>
  );
  if (mobile) {
    return (
      <DialogSheet dialogRef={dialogRef} labelledBy={titleId} onDismiss={handleClose}>
        {content}
      </DialogSheet>
    );
  }

  return createPortal(
    <div className="create-ws-backdrop" onMouseDown={handleClose}>
      <div
        ref={dialogRef}
        className="create-ws-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {content}
      </div>
    </div>,
    document.body,
  );
}
