import { useEffect, useRef, useState, type FormEvent, type ReactElement, type RefObject } from "react";
import type { TeamListItem, TeamVisibility } from "@tn/core/contracts";
import { DialogSheet, useSheetDialog } from "../../../../common/ui/index.ts";

export interface TeamDialogValues {
  name: string;
  icon: string | null;
  visibility: TeamVisibility;
}

interface TeamDialogProps {
  mode: "create" | "edit";
  initial?: TeamListItem;
  busy: boolean;
  onSubmit: (values: TeamDialogValues) => Promise<void>;
  onClose: () => void;
}

const VISIBILITY_RANK: Readonly<Record<TeamVisibility, number>> = { open: 2, closed: 1, private: 0 };

const VISIBILITIES: ReadonlyArray<{ value: TeamVisibility; label: string }> = [
  { value: "open", label: "Open (anyone in workspace can join)" },
  { value: "closed", label: "Closed (anyone can request to join)" },
  { value: "private", label: "Private (invite only)" },
];

export function isVisibilityNarrowed(from: TeamVisibility, to: TeamVisibility): boolean {
  return VISIBILITY_RANK[to] < VISIBILITY_RANK[from];
}

function parseVisibility(raw: string): TeamVisibility {
  if (raw === "open" || raw === "closed" || raw === "private") return raw;
  return "open";
}

function renderDialogFooter(opts: {
  mode: "create" | "edit";
  confirmNarrow: boolean;
  busy: boolean;
  canSubmit: boolean;
  onBack: () => void;
  onClose: () => void;
  confirmRef: RefObject<HTMLButtonElement | null>;
}): ReactElement {
  if (opts.confirmNarrow) {
    return (
      <div className="team-dialog__confirm" role="alert">
        <p className="team-dialog__confirm-text">Non-members will lose access</p>
        <div className="team-dialog__actions dialog-sheet__actions">
          <button type="button" className="team-dialog__btn" onClick={opts.onBack} disabled={opts.busy}>
            Back
          </button>
          <button ref={opts.confirmRef} type="submit" className="team-dialog__btn team-dialog__btn--danger" disabled={opts.busy}>
            Confirm
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="team-dialog__actions dialog-sheet__actions">
      <button type="button" className="team-dialog__btn" onClick={opts.onClose} disabled={opts.busy}>
        Cancel
      </button>
      <button type="submit" className="team-dialog__btn team-dialog__btn--primary" disabled={opts.busy || !opts.canSubmit}>
        {opts.mode === "create" ? "Create" : "Save"}
      </button>
    </div>
  );
}

/** Create or edit teamspace dialog; confirms before narrowing visibility. */
export function TeamDialog({ mode, initial, busy, onSubmit, onClose }: TeamDialogProps): ReactElement {
  const [name, setName] = useState(initial?.name ?? "");
  const [icon, setIcon] = useState(initial?.icon ?? "");
  const [visibility, setVisibility] = useState<TeamVisibility>(initial?.visibility ?? "open");
  const [confirmNarrow, setConfirmNarrow] = useState(false);

  const trimmedName = name.trim();
  const trimmedIcon = icon.trim();
  const narrowing = mode === "edit" && initial !== undefined && isVisibilityNarrowed(initial.visibility, visibility);

  // `true` tells the sheet's Back handling that the dialog stayed open, so it keeps its history entry.
  const dismiss = (): true | void => {
    if (busy) return true;
    onClose();
  };
  const { mobile, dialogRef } = useSheetDialog(dismiss);

  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirmNarrow) confirmRef.current?.focus();
  }, [confirmNarrow]);

  function handleFormSubmit(e: FormEvent<HTMLFormElement>): void {
    e.preventDefault();
    if (trimmedName.length === 0 || busy) return;
    if (narrowing && !confirmNarrow) {
      setConfirmNarrow(true);
      return;
    }
    void onSubmit({
      name: trimmedName,
      icon: trimmedIcon.length > 0 ? trimmedIcon : null,
      visibility,
    });
  }

  const form = (
    <form className={mobile ? undefined : "team-dialog__card"} onSubmit={handleFormSubmit}>
      <h2 id="team-dialog-title" className="team-dialog__title">
        {mode === "create" ? "Create teamspace" : "Edit teamspace"}
      </h2>
      <label className="team-dialog__field">
        <span className="team-dialog__label">Name</span>
        <input
          type="text"
          className="team-dialog__input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          required
        />
      </label>
      <label className="team-dialog__field">
        <span className="team-dialog__label">Icon</span>
        <input
          type="text"
          className="team-dialog__input"
          value={icon}
          onChange={(e) => setIcon(e.target.value)}
          maxLength={8}
          placeholder="e.g. 🎨"
        />
      </label>
      <label className="team-dialog__field">
        <span className="team-dialog__label">Visibility</span>
        <select
          className="team-dialog__input"
          value={visibility}
          onChange={(e) => {
            setVisibility(parseVisibility(e.target.value));
            setConfirmNarrow(false);
          }}
        >
          {VISIBILITIES.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </label>
      {renderDialogFooter({
        mode,
        confirmNarrow,
        busy,
        canSubmit: trimmedName.length > 0,
        onBack: () => setConfirmNarrow(false),
        onClose,
        confirmRef,
      })}
    </form>
  );
  if (mobile) {
    return (
      <DialogSheet dialogRef={dialogRef} labelledBy="team-dialog-title" onDismiss={dismiss}>
        {form}
      </DialogSheet>
    );
  }
  return (
    <div
      ref={dialogRef}
      className="team-dialog__backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="team-dialog-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      {form}
    </div>
  );
}
