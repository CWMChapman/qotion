import { useEffect, useId, useState, type FormEvent, type ReactElement } from "react";
import type { DeleteTeamRequest, TeamId, TeamListItem } from "@tn/core/contracts";
import { DialogSheet, useSheetDialog } from "../../../../common/ui/index.ts";
import { useAccount } from "../../../account/index.ts";
import { toTeamsErrorMessage } from "../state.ts";
import { teamsActions, teamsStore } from "../store.ts";
import { useTeamsStore } from "../useStore.ts";
import "./DeleteTeamDialog.css";

export interface DeleteTeamDialogProps {
  team: { id: TeamId; name: string };
  onClose: () => void;
  /** Called after the server deleted the teamspace (the store already dropped it). */
  onDeleted?: () => void;
}

type PagesChoice = "trash" | "move";

/** The default General teamspace and personal teamspaces cannot be deleted. */
function blockedReason(current: TeamListItem | null): string | null {
  if (current === null) return null;
  if (current.isDefault === true) return "The default teamspace can't be deleted.";
  if (current.kind === "personal") return "Personal teamspaces can't be deleted.";
  return null;
}

interface ChoicesProps {
  choice: PagesChoice;
  onChoice: (choice: PagesChoice) => void;
  targets: readonly TeamListItem[];
  target: TeamListItem | undefined;
  onTarget: (id: string) => void;
  busy: boolean;
}

/** Radio: move pages to another teamspace (with its picker) or to Trash. */
function DeleteTeamChoices({ choice, onChoice, targets, target, onTarget, busy }: ChoicesProps): ReactElement {
  return (
    <fieldset className="delete-team__choices">
      <label className="delete-team__option">
        <input
          type="radio"
          name="delete-team-pages"
          value="trash"
          checked={choice === "trash"}
          onChange={() => onChoice("trash")}
          disabled={busy}
        />
        <span>Move pages to Trash</span>
      </label>
      <label className="delete-team__option">
        <input
          type="radio"
          name="delete-team-pages"
          value="move"
          checked={choice === "move"}
          onChange={() => onChoice("move")}
          disabled={busy || targets.length === 0}
        />
        <span>Move pages to another teamspace</span>
      </label>
      {choice === "move" && targets.length > 0 && (
        <select
          aria-label="Target teamspace"
          className="delete-team__select"
          value={target?.id ?? ""}
          onChange={(event) => onTarget(event.target.value)}
          disabled={busy}
        >
          {targets.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      )}
      {choice === "move" && (
        <p className="delete-team__warning">Pages moved to another teamspace can be seen by more people.</p>
      )}
    </fieldset>
  );
}

interface DeleteTeamFormState {
  reason: string | null;
  loading: boolean;
  current: TeamListItem | null;
  choice: PagesChoice;
  targets: readonly TeamListItem[];
  target: TeamListItem | undefined;
  busy: boolean;
  canDelete: boolean;
  error: string | null;
}

interface DeleteTeamFormHandlers {
  onChoice: (choice: PagesChoice) => void;
  onTarget: (id: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}

function DeleteTeamForm({
  teamName,
  titleId,
  card,
  state,
  handlers,
}: {
  teamName: string;
  titleId: string;
  card: boolean;
  state: DeleteTeamFormState;
  handlers: DeleteTeamFormHandlers;
}): ReactElement {
  return (
    <form className={card ? "delete-team__card" : "delete-team__form"} onSubmit={handlers.onSubmit}>
      <h2 id={titleId} className="delete-team__title">
        Delete {teamName}?
      </h2>
      {state.reason !== null ? (
        <p className="delete-team__text">{state.reason}</p>
      ) : (
        <>
          <p className="delete-team__text">Its pages can be moved to another teamspace or sent to Trash.</p>
          <DeleteTeamChoices
            choice={state.choice}
            onChoice={handlers.onChoice}
            targets={state.targets}
            target={state.target}
            onTarget={handlers.onTarget}
            busy={state.busy}
          />
        </>
      )}
      {state.error !== null && (
        <p className="delete-team__error" role="alert">
          {state.error}
        </p>
      )}
      <div className="delete-team__actions dialog-sheet__actions">
        <button type="button" className="delete-team__btn" onClick={handlers.onCancel} disabled={state.busy}>
          Cancel
        </button>
        {state.reason === null && (
          <button type="submit" className="delete-team__btn delete-team__confirm" disabled={!state.canDelete}>
            {state.busy ? "Deleting…" : "Delete teamspace"}
          </button>
        )}
      </div>
      {state.loading && state.current === null && <p className="delete-team__loading">Loading teamspaces…</p>}
    </form>
  );
}

/**
 * Deletes a teamspace: its pages move to another teamspace or to the caller's Trash. Opened from the Teamspaces
 * tab and from the sidebar's team menu.
 */
export function DeleteTeamDialog({ team, onClose, onDeleted }: DeleteTeamDialogProps): ReactElement {
  const { accountIndex, userId, workspace } = useAccount();
  const teams = useTeamsStore((s) => s.teams);
  const loading = useTeamsStore((s) => s.loading);
  const [choice, setChoice] = useState<PagesChoice>("trash");
  const [targetId, setTargetId] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();

  useEffect(() => {
    const ctx = { account: accountIndex, userId, workspaceId: workspace.id };
    teamsActions.setContext(ctx);
    if (teamsStore.getState().teams.length === 0) void teamsActions.load(ctx);
    else void teamsActions.refresh();
  }, [accountIndex, userId, workspace.id]);

  // `true` tells the sheet's Back handling that the dialog stayed open, so it keeps its history entry.
  const dismiss = (): true | void => (busy ? true : onClose());
  const { mobile, dialogRef } = useSheetDialog(dismiss);

  const current = teams.find((item) => item.id === team.id) ?? null;
  const reason = blockedReason(current);
  const targets = teams.filter((item) => item.id !== team.id && item.kind !== "personal");
  const target = targets.find((item) => item.id === targetId) ?? targets[0];
  const canDelete = !busy && reason === null && (choice === "trash" || target !== undefined);

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!canDelete) return;
    const body: DeleteTeamRequest =
      choice === "move" && target !== undefined ? { pages: "move", targetTeamId: target.id } : { pages: "trash" };
    setBusy(true);
    setError(null);
    void teamsActions
      .removeTeam(team.id, body)
      .then(() => {
        onDeleted?.();
        onClose();
      })
      .catch((err: unknown) => setError(toTeamsErrorMessage(err)))
      .finally(() => setBusy(false));
  }

  const formState: DeleteTeamFormState = { reason, loading, current, choice, targets, target, busy, canDelete, error };
  const form = (
    <DeleteTeamForm
      teamName={team.name}
      titleId={titleId}
      card={!mobile}
      state={formState}
      handlers={{ onChoice: setChoice, onTarget: setTargetId, onSubmit: handleSubmit, onCancel: dismiss }}
    />
  );

  if (mobile) {
    return (
      <DialogSheet dialogRef={dialogRef} labelledBy={titleId} onDismiss={dismiss}>
        {form}
      </DialogSheet>
    );
  }
  return (
    <div
      ref={dialogRef}
      className="delete-team__backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      {form}
    </div>
  );
}
