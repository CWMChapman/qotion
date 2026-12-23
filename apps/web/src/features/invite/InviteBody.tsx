import type { PreviewInvitationResponse } from "@tn/core/contracts";
import type { ReactElement } from "react";
import { Link } from "../../common/routing/index.ts";
import { AccountPicker } from "./AccountPicker.tsx";
import { InvitePreviewCard } from "./InvitePreviewCard.tsx";
import { SIGN_IN_FOR_INVITE, type InviteErrorState, type InviteHandlers, type InvitePhase, type InvitePicker } from "./inviteState.ts";

/** The one-line state of the invite, before any card. */
function PhaseMessage({ phase }: { phase: InvitePhase }): ReactElement | null {
  if (phase === "no-invite") return <p className="invite__meta">No invite</p>;
  if (phase === "loading") return <p className="invite__meta">Loading invite...</p>;
  if (phase === "declined") return <p className="invite__meta">Invitation declined</p>;
  return null;
}

function StorageHelp({ phase }: { phase: InvitePhase }): ReactElement | null {
  if (phase !== "storage-unavailable") return null;
  return (
    <>
      <p className="invite__meta">Sign in, then open the link again</p>
      <Link className="invite__link" to={SIGN_IN_FOR_INVITE}>
        Sign in
      </Link>
    </>
  );
}

function InviteLinks({ phase, errorState }: { phase: InvitePhase; errorState: InviteErrorState | null }): ReactElement {
  return (
    <>
      {(phase === "terminal-error" || phase === "no-invite" || phase === "declined") && (
        <Link className="invite__home" to="/">
          Go to your workspace
        </Link>
      )}
      {errorState?.showSwitchAccount === true && (
        <Link className="invite__link" to={SIGN_IN_FOR_INVITE}>
          Add account
        </Link>
      )}
    </>
  );
}

function ReadyBody(props: {
  phase: InvitePhase;
  preview: PreviewInvitationResponse | null;
  picker: InvitePicker;
  busy: boolean;
  handlers: InviteHandlers;
}): ReactElement | null {
  const { phase, preview, picker, busy, handlers } = props;
  if (phase !== "ready") return null;
  if (preview !== null) {
    return <InvitePreviewCard preview={preview} picker={picker} busy={busy} handlers={handlers} />;
  }
  if (picker.accounts.length === 0) return null;
  return (
    <AccountPicker
      accounts={picker.accounts}
      selectedIndex={picker.selectedIndex}
      disabled={busy}
      onChange={handlers.onAccountChange}
    />
  );
}

export function InviteBody(props: {
  phase: InvitePhase;
  preview: PreviewInvitationResponse | null;
  picker: InvitePicker;
  busy: boolean;
  errorState: InviteErrorState | null;
  handlers: InviteHandlers;
}): ReactElement {
  const { phase, preview, picker, busy, errorState, handlers } = props;
  return (
    <>
      <PhaseMessage phase={phase} />
      <StorageHelp phase={phase} />
      {errorState !== null && (
        <p className="invite__error" role="alert">
          {errorState.message}
        </p>
      )}
      <InviteLinks phase={phase} errorState={errorState} />
      <ReadyBody phase={phase} preview={preview} picker={picker} busy={busy} handlers={handlers} />
    </>
  );
}
