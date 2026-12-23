import { useId, useState } from "react";
import type { FormEvent, ReactElement } from "react";
import {
  CreateInvitationRequest,
  type CreateInvitationResponse,
  type InviteRole,
  type TeamId,
  type TeamListItem,
  type WorkspaceRole,
} from "@tn/core/contracts";
import { assignableInviteRoles } from "@tn/core/domain";
import { useDialog } from "../../useDialog.ts";
import { InviteCreatedStep } from "./InviteCreatedStep.tsx";
import { ApiError, fieldErrors } from "../../../../common/api/index.ts";
import { toastStore } from "../../../../common/ui/index.ts";
import { membersStore } from "../store.ts";

const ROLE_LABELS: Readonly<Record<InviteRole, string>> = {
  admin: "Admin",
  member: "Member",
};

export interface InviteDialogProps {
  actorRole: WorkspaceRole;
  teams: readonly TeamListItem[];
  onInvite: (input: CreateInvitationRequest) => Promise<CreateInvitationResponse>;
  onClose: () => void;
}

function isValidEmail(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed === "") return false;
  return CreateInvitationRequest.safeParse({ email: trimmed, role: "member", mode: "strict" }).success;
}

function toInviteRole(value: string): InviteRole {
  return value === "admin" ? "admin" : "member";
}

function defaultTeamIds(teams: readonly TeamListItem[]): TeamId[] {
  return teams.filter((t) => t.visibility === "open").map((t) => t.id);
}

interface TeamCheckboxesProps {
  teams: readonly TeamListItem[];
  selected: readonly TeamId[];
  onToggle: (teamId: TeamId) => void;
}

function TeamCheckboxes({ teams, selected, onToggle }: TeamCheckboxesProps): ReactElement | null {
  if (teams.length === 0) return null;
  return (
    <fieldset className="invite-dialog__teams">
      <legend className="invite-dialog__label">Teamspaces</legend>
      {teams.map((team) => (
        <label key={team.id} className="invite-dialog__checkbox">
          <input type="checkbox" checked={selected.includes(team.id)} onChange={() => onToggle(team.id)} />
          <span>{team.name}</span>
        </label>
      ))}
    </fieldset>
  );
}

function buildInvitePayload(opts: {
  trimmedEmail: string;
  effectiveRole: InviteRole;
  strict: boolean;
  teamIds: readonly TeamId[];
}): CreateInvitationRequest {
  return {
    ...(opts.trimmedEmail !== "" ? { email: opts.trimmedEmail } : {}),
    role: opts.effectiveRole,
    mode: opts.strict ? "strict" : "any",
    ...(opts.teamIds.length > 0 ? { teamIds: [...opts.teamIds] } : {}),
  };
}

function inviteErrorText(err: unknown, email: string): string {
  if (err instanceof ApiError && err.code === "CONFLICT") return `${email} is already a member`;
  return err instanceof Error ? err.message : "Failed to create invitation";
}

/** `onInvite` appends to the pending list, so an email already listed reloads the list instead. */
function useSendInvite(onInvite: InviteDialogProps["onInvite"]): InviteDialogProps["onInvite"] {
  return async (input) => {
    const email = input.email?.toLowerCase();
    const listed = membersStore.getState().invitations.find((inv) => email !== undefined && inv.email === email);
    const res = await onInvite(input);
    if (listed === undefined) return res;
    await membersStore.actions.load();
    if (res.invitation.id === listed.id) {
      toastStore.show({ message: res.emailSent ? "Invitation resent" : "Already invited — copy the link" });
    }
    return res;
  };
}

/** Modal dialog for creating email or link-only workspace invitations. */
export function InviteDialog({ actorRole, teams, onInvite, onClose }: InviteDialogProps): ReactElement {
  const titleId = useId();
  const send = useSendInvite(onInvite);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InviteRole>("member");
  const [strict, setStrict] = useState(false);
  const [teamIds, setTeamIds] = useState<TeamId[]>(() => defaultTeamIds(teams));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [emailRejected, setEmailRejected] = useState(false);
  const [result, setResult] = useState<{ res: CreateInvitationResponse; hadEmail: boolean } | null>(null);
  // Closing mid-request would lose the link the server is about to return.
  const dialogRef = useDialog<HTMLDivElement>(() => {
    if (!submitting) onClose();
  });

  const availableRoles = assignableInviteRoles(actorRole);
  const trimmedEmail = email.trim();
  const hasEmail = trimmedEmail !== "";
  const emailValid = isValidEmail(trimmedEmail);
  const effectiveRole: InviteRole = hasEmail ? role : "member";
  const canSubmit = !submitting && (hasEmail ? emailValid : !strict);

  const handleEmailChange = (next: string): void => {
    const wasEmpty = trimmedEmail === "";
    const isEmpty = next.trim() === "";
    setEmail(next);
    if (wasEmpty && !isEmpty) setStrict(true);
    if (!wasEmpty && isEmpty) {
      setStrict(false);
      setRole("member");
    }
  };

  const toggleTeam = (teamId: TeamId): void => {
    setTeamIds((prev) => (prev.includes(teamId) ? prev.filter((id) => id !== teamId) : [...prev, teamId]));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    setEmailRejected(false);
    try {
      const res = await send(buildInvitePayload({ trimmedEmail, effectiveRole, strict, teamIds }));
      setResult({ res, hadEmail: hasEmail });
    } catch (err) {
      setEmailRejected(fieldErrors(err)["email"] !== undefined);
      setError(inviteErrorText(err, trimmedEmail));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div ref={dialogRef} className="invite-dialog__backdrop">
      {result !== null ? (
        <InviteCreatedStep titleId={titleId} result={result.res} hadEmail={result.hadEmail} onClose={onClose} />
      ) : (
        <form
          className="invite-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onSubmit={(e) => void handleSubmit(e)}
        >
          <h2 id={titleId} className="invite-dialog__title">
            Invite to workspace
          </h2>
          {error !== null && (
            <p className="invite-dialog__error" id={`${titleId}-error`} role="alert">
              {error}
            </p>
          )}
          <label className="invite-dialog__field">
            <span className="invite-dialog__label">Email (optional)</span>
            <input
              type="email"
              className="invite-dialog__input"
              placeholder="colleague@example.com"
              aria-invalid={emailRejected}
              aria-describedby={emailRejected ? `${titleId}-error` : undefined}
              value={email}
              onChange={(e) => handleEmailChange(e.target.value)}
            />
          </label>
          <label className="invite-dialog__field">
            <span className="invite-dialog__label">Role</span>
            <select
              className="invite-dialog__select"
              value={effectiveRole}
              disabled={!hasEmail}
              onChange={(e) => setRole(toInviteRole(e.target.value))}
            >
              {availableRoles.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </label>
          <label className="invite-dialog__checkbox">
            <input type="checkbox" checked={strict} onChange={(e) => setStrict(e.target.checked)} />
            <span>Only this email can join</span>
          </label>
          <TeamCheckboxes teams={teams} selected={teamIds} onToggle={toggleTeam} />
          <div className="invite-dialog__actions">
            <button type="button" className="btn-ghost" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button type="submit" className="invite-dialog__primary" disabled={!canSubmit}>
              {submitting ? "Creating…" : "Create invite"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
