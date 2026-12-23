import type { DeviceAccount, PreviewInvitationResponse } from "@tn/core/contracts";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { navigate } from "../../common/routing/index.ts";
import { acceptInvitation, declineInvitationByToken } from "./api.ts";
import { InviteBody } from "./InviteBody.tsx";
import {
  invitedAccount,
  mapInviteError,
  type InviteErrorState,
  type InvitePhase,
} from "./inviteState.ts";
import { bootInvite, runPreview } from "./inviteFlow.ts";
import { clearToken, readToken } from "./pendingToken.ts";
import "./InviteView.css";

/** Renders the `/invite` landing, preview, account picker, and explicit Join flow. */
export function InviteView(): ReactElement {
  const [token] = useState<string | null>(() => readToken());
  const [phase, setPhase] = useState<InvitePhase>(() => (token === null ? "no-invite" : "loading"));
  const [accounts, setAccounts] = useState<readonly DeviceAccount[]>([]);
  // Null until the user picks one: the default then follows the accounts list and the invite.
  const [pickedIndex, setPickedIndex] = useState<number | null>(null);
  const [preview, setPreview] = useState<PreviewInvitationResponse | null>(null);
  const [errorState, setErrorState] = useState<InviteErrorState | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [declining, setDeclining] = useState(false);
  // Only the latest preview may apply: a slow one must not overwrite the account picked after it started.
  const previewSeq = useRef(0);
  const hasPicked = useRef(false);

  useEffect(() => {
    if (token === null) return;
    let isCancelled = false;
    const activeToken = token;
    const setters = { setErrorState, setPhase, setPreview };
    void bootInvite({
      token: activeToken,
      isCancelled: () => isCancelled,
      setAccounts,
      ...setters,
      preview: (account) =>
        hasPicked.current
          ? Promise.resolve(null)
          : runPreview({ token: activeToken, account, cancelled: () => isCancelled, seq: previewSeq, setters }),
    });
    return () => {
      isCancelled = true;
    };
  }, [token]);

  const selectedAccount =
    accounts.find((account) => account.index === pickedIndex) ?? invitedAccount(accounts, preview?.emailHint ?? null);
  const selectedIndex = selectedAccount?.index ?? 0;

  function handleAccountChange(nextIndex: number): void {
    hasPicked.current = true;
    setPickedIndex(nextIndex);
    const nextAccount = accounts.find((account) => account.index === nextIndex);
    if (token !== null && nextAccount !== undefined) {
      void runPreview({
        token,
        account: nextAccount,
        cancelled: () => false,
        seq: previewSeq,
        setters: { setErrorState, setPhase, setPreview },
      });
    }
  }

  async function handleJoin(): Promise<void> {
    if (submitting || token === null || selectedAccount === undefined) return;
    setSubmitting(true);
    setErrorState(null);
    try {
      const res = await acceptInvitation(token, {
        account: selectedAccount.index,
        userId: selectedAccount.userId,
      });
      clearToken();
      navigate(`/u/${selectedAccount.index}/w/${res.workspaceSlug}`, { replace: true });
    } catch (err) {
      const mapped = mapInviteError(err, preview?.emailHint ?? null);
      if (mapped.terminal) {
        clearToken();
        setPhase("terminal-error");
      }
      setErrorState(mapped);
      setSubmitting(false);
    }
  }

  async function handleDecline(): Promise<void> {
    if (declining || token === null || selectedAccount === undefined) return;
    setDeclining(true);
    setErrorState(null);
    try {
      await declineInvitationByToken(token, {
        account: selectedAccount.index,
        userId: selectedAccount.userId,
      });
      clearToken();
      setPhase("declined");
    } catch (err) {
      const mapped = mapInviteError(err, preview?.emailHint ?? null);
      if (mapped.terminal) {
        clearToken();
        setPhase("terminal-error");
      }
      setErrorState(mapped);
    } finally {
      setDeclining(false);
    }
  }

  return (
    <main className="invite">
      <section className="invite__card">
        <InviteBody
          phase={phase}
          preview={preview}
          picker={{ accounts, selectedIndex, canJoin: selectedAccount !== undefined }}
          busy={submitting || declining}
          errorState={errorState}
          handlers={{
            onAccountChange: handleAccountChange,
            onJoin: () => void handleJoin(),
            onDecline: () => void handleDecline(),
          }}
        />
      </section>
    </main>
  );
}
