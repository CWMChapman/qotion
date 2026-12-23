import { useState } from "react";
import type { ReactElement } from "react";
import type { Invitation, InvitationId } from "@tn/core/contracts";
import { copyText } from "../../../../common/clipboard/copyText.ts";
import { ConfirmDialog } from "../../../../common/ui/index.ts";

export interface PendingInvitesProps {
  invitations: readonly Invitation[];
  pendingInvites: readonly InvitationId[];
  onGetLink: (invitationId: InvitationId) => Promise<string | null>;
  onRevoke: (invitationId: InvitationId) => void;
}

const DATE_FORMAT = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

function formatExpires(instant: string): string {
  const date = new Date(instant);
  return Number.isNaN(date.getTime()) ? "" : `Expires ${DATE_FORMAT.format(date)}`;
}

/**
 * Shown when the copy was refused: fetching the link used up the click (iOS Safari and Firefox over plain http).
 * Its Copy button holds the link already, so it copies from the click itself.
 */
function ManualCopy({ link, onCopied }: { link: string; onCopied: () => void }): ReactElement {
  const handleCopy = async (): Promise<void> => {
    if (await copyText(link)) onCopied();
  };

  return (
    <div className="members-tab__manual">
      <p role="status">Couldn't copy. Copy again, or select the link and copy it manually.</p>
      <div className="members-tab__manual-row">
        <input type="text" readOnly value={link} aria-label="Invite link" onFocus={(e) => e.target.select()} />
        <button type="button" className="btn-ghost" onClick={() => void handleCopy()}>
          Copy
        </button>
      </div>
    </div>
  );
}

/** List of pending workspace invitations with copy-link and revoke actions. */
export function PendingInvites({
  invitations,
  pendingInvites,
  onGetLink,
  onRevoke,
}: PendingInvitesProps): ReactElement {
  const [copiedId, setCopiedId] = useState<InvitationId | null>(null);

  const [manual, setManual] = useState<{ id: InvitationId; link: string } | null>(null);

  const [revoking, setRevoking] = useState<Invitation | null>(null);

  const handleCopy = async (invitationId: InvitationId): Promise<void> => {
    const link = await onGetLink(invitationId);
    if (link === null) return;
    if (await copyText(link)) markCopied(invitationId);
    else setManual({ id: invitationId, link });
  };

  const markCopied = (invitationId: InvitationId): void => {
    setCopiedId(invitationId);
    setManual(null);
  };

  return (
    <section className="members-tab__section" aria-labelledby="pending-invites-heading">
      <h2 id="pending-invites-heading" className="members-tab__subheading">
        Pending invitations
      </h2>
      {invitations.length === 0 ? (
        <p className="members-tab__empty">No pending invitations.</p>
      ) : (
        <ul className="members-tab__list">
          {invitations.map((inv) => {
            const busy = pendingInvites.includes(inv.id);
            const targetLabel = inv.email ?? "Anyone with the link";
            return (
              <li key={inv.id} className="members-tab__row">
                <div className="members-tab__info">
                  <span className="members-tab__name">{targetLabel}</span>
                  <span className="members-tab__email">
                    {inv.role} · {inv.mode === "strict" ? "email only" : "any account"} · {formatExpires(inv.expiresAt)}
                  </span>
                </div>
                <div className="members-tab__controls">
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={busy}
                    onClick={() => void handleCopy(inv.id)}
                  >
                    {copiedId === inv.id ? "Copied" : "Copy link"}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost members-tab__danger-btn"
                    disabled={busy}
                    aria-label={`Revoke invitation for ${targetLabel}`}
                    onClick={() => setRevoking(inv)}
                  >
                    Revoke
                  </button>
                </div>
                {manual?.id === inv.id && <ManualCopy link={manual.link} onCopied={() => markCopied(inv.id)} />}
              </li>
            );
          })}
        </ul>
      )}
      {revoking !== null && (
        <ConfirmDialog
          title="Revoke invitation?"
          description={`The invitation for “${revoking.email ?? "Anyone with the link"}” will stop working.`}
          confirmLabel="Revoke"
          danger
          onCancel={() => setRevoking(null)}
          onConfirm={() => {
            setRevoking(null);
            onRevoke(revoking.id);
          }}
        />
      )}
    </section>
  );
}
