import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { MyInvitation } from "@tn/core/contracts";
import { navigate } from "../../../common/routing/index.ts";
import { initialOf } from "../../../common/text/initial.ts";
import { accountActions, useAccountStore } from "../../account/index.ts";
import { invitesStore, useInvitesStore } from "../useStore.ts";
import "./MyInvites.css";

function toText(err: unknown): string {
  if (err instanceof Error) return err.message;
  return "Could not open the workspace";
}

/** Pending invitations for the signed-in user: Accept joins the workspace, Decline drops the row. */
export function MyInvites({ onAccepted }: { onAccepted?: () => void }): ReactElement | null {
  const accountIndex = useAccountStore((s) => s.current?.index ?? null);
  const userId = useAccountStore((s) => s.current?.user.userId ?? null);
  const items = useInvitesStore((s) => s.items);
  const pendingIds = useInvitesStore((s) => s.pendingIds);
  const storeError = useInvitesStore((s) => s.error);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (accountIndex === null || userId === null) return;
    const ctx = { account: accountIndex, userId };
    invitesStore.actions.setContext(ctx);
    void invitesStore.actions.load(ctx);
  }, [accountIndex, userId]);

  if (items.length === 0 && storeError === null && actionError === null) return null;

  const dismiss = (): void => {
    setActionError(null);
    invitesStore.actions.clearError();
  };

  async function handleAccept(invitation: MyInvitation): Promise<void> {
    if (accountIndex === null) return;
    setActionError(null);
    try {
      const res = await invitesStore.actions.accept(invitation.id);
      await accountActions.enterWorkspace(accountIndex, res.workspaceSlug);
      navigate(`/u/${accountIndex}/w/${res.workspaceSlug}`, { replace: true });
      onAccepted?.();
    } catch (err) {
      // API errors are already in the store; only a failed workspace load needs its own line.
      if (invitesStore.getState().error === null) setActionError(toText(err));
    }
  }

  async function handleDecline(invitation: MyInvitation): Promise<void> {
    try {
      await invitesStore.actions.decline(invitation.id);
    } catch {
      // The store drops the row and holds the message.
    }
  }

  const error = actionError ?? storeError;

  return (
    <section className="my-invites" aria-label="Invitations">
      {items.length > 0 && <h3 className="my-invites__title">Invitations</h3>}
      {error !== null && (
        <div className="my-invites__error" role="alert">
          <span>{error}</span>
          <button type="button" className="my-invites__dismiss" onClick={dismiss}>
            Dismiss
          </button>
        </div>
      )}
      {items.length > 0 && (
        <ul className="my-invites__list">
          {items.map((invitation) => {
            const pending = pendingIds.includes(invitation.id);
            const inviter = invitation.inviterName === null ? "an invitation" : `Invited by ${invitation.inviterName}`;
            return (
              <li key={invitation.id} className="my-invites__row">
                <span className="my-invites__icon" aria-hidden="true">
                  {invitation.workspaceIcon ?? initialOf(invitation.workspaceName, "W")}
                </span>
                <span className="my-invites__body">
                  <span className="my-invites__name">{invitation.workspaceName}</span>
                  <span className="my-invites__meta">
                    {inviter} · {invitation.role}
                  </span>
                </span>
                <span className="my-invites__actions">
                  <button
                    type="button"
                    className="my-invites__btn my-invites__btn--primary"
                    disabled={pending}
                    onClick={() => void handleAccept(invitation)}
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    className="my-invites__btn"
                    disabled={pending}
                    onClick={() => void handleDecline(invitation)}
                  >
                    Decline
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
