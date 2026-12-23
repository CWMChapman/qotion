import { useId, useState, type FormEvent, type ReactElement } from "react";
import { DialogSheet, useSheetDialog } from "../../../common/ui/index.ts";
import "./DeleteWorkspaceDialog.css";

interface DeleteWorkspaceDialogProps {
  name: string;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (confirmName: string) => void;
}

/** Deletes a workspace after the user types its name; the Delete button unlocks only on an exact match. */
export function DeleteWorkspaceDialog({
  name,
  busy,
  error,
  onCancel,
  onConfirm,
}: DeleteWorkspaceDialogProps): ReactElement {
  const [typed, setTyped] = useState("");
  const titleId = useId();
  const inputId = useId();
  const errorId = useId();
  const matches = typed.trim() === name.trim();

  // `true` tells the sheet's Back handling that the dialog stayed open, so it keeps its history entry.
  const dismiss = (): true | void => (busy ? true : onCancel());
  const { mobile, dialogRef } = useSheetDialog(dismiss);

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (busy || !matches) return;
    onConfirm(typed.trim());
  }

  const content = (
    <>
      <h2 id={titleId} className="delete-workspace__title">
        Delete workspace
      </h2>
      <p className="delete-workspace__text">
        This deletes <strong>{name}</strong> for everyone. Members lose access now; its pages and files are erased
        after 30 days.
      </p>
      <form className="delete-workspace__form" onSubmit={handleSubmit}>
        <label htmlFor={inputId} className="delete-workspace__label">
          Type the workspace name to confirm
          <input
            id={inputId}
            type="text"
            className="delete-workspace__input"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            maxLength={100}
            autoComplete="off"
            aria-invalid={typed !== "" && !matches}
            aria-describedby={error === null ? undefined : errorId}
            disabled={busy}
          />
        </label>
        {error !== null && (
          <p className="delete-workspace__error" id={errorId} role="alert">
            {error}
          </p>
        )}
        <div className="delete-workspace__actions dialog-sheet__actions">
          <button type="button" className="delete-workspace__btn" onClick={dismiss} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="delete-workspace__btn delete-workspace__confirm" disabled={busy || !matches}>
            {busy ? "Deleting…" : "Delete workspace"}
          </button>
        </div>
      </form>
    </>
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
      className="delete-workspace__backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <div className="delete-workspace__card">{content}</div>
    </div>
  );
}
