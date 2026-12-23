import type { PreviewInvitationResponse } from "@tn/core/contracts";
import type { ReactElement } from "react";
import { AccountPicker } from "./AccountPicker.tsx";
import type { InviteHandlers, InvitePicker } from "./inviteState.ts";

interface InvitePreviewCardProps {
  preview: PreviewInvitationResponse;
  picker: InvitePicker;
  busy: boolean;
  handlers: InviteHandlers;
}

export function InvitePreviewCard({ preview, picker, busy, handlers }: InvitePreviewCardProps): ReactElement {
  const { icon, name } = preview.workspace;
  return (
    <>
      <h1 className="invite__title">
        {icon !== null ? (
          <>
            <span className="invite__icon">{icon}</span>{" "}
          </>
        ) : null}
        {name}
      </h1>
      {preview.inviterName !== null ? <p className="invite__meta">Invited by {preview.inviterName}</p> : null}
      <p className="invite__meta">Role: {preview.role}</p>
      {preview.emailHint !== null ? <p className="invite__meta">For {preview.emailHint}</p> : null}
      {picker.accounts.length > 0 ? (
        <AccountPicker
          accounts={picker.accounts}
          selectedIndex={picker.selectedIndex}
          disabled={busy}
          onChange={handlers.onAccountChange}
        />
      ) : null}
      <div className="invite__actions">
        <button type="button" className="invite__join" disabled={busy || !picker.canJoin} onClick={handlers.onJoin}>
          Join
        </button>
        {preview.emailHint !== null ? (
          <button type="button" className="invite__decline" disabled={busy || !picker.canJoin} onClick={handlers.onDecline}>
            Decline
          </button>
        ) : null}
      </div>
    </>
  );
}
