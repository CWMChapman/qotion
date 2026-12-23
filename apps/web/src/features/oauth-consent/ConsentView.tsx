import { useEffect, type ReactElement } from "react";
import { navigate, useLocation } from "../../common/routing/index.ts";
import { accountActions, useAccountStore } from "../account/index.ts";
import type { ConsentAccountContext } from "./api.ts";
import { ClientHeader } from "./components/ClientHeader.tsx";
import { WorkspacePicker } from "./components/WorkspacePicker.tsx";
import { canAllow, oauthConsentStore } from "./store.ts";
import { useOAuthConsentStore } from "./useStore.ts";
import "./Consent.css";

function extractOAuthQuery(search: string): string {
  return search.startsWith("?") ? search.slice(1) : search;
}

function formatError(error: string | null, errorCode: string | null, email: string): string | null {
  if (error === null) return null;
  if (errorCode === "ACCOUNT_MISMATCH") {
    return `This browser's active account is not ${email}. Choose "Use another account" to sign in as ${email} again, then retry.`;
  }
  return error;
}

interface ConsentBodyProps {
  oauthQuery: string;
  email: string;
  signInHref: string;
  ctx: ConsentAccountContext | null;
}

function useConsentEffects(oauthQuery: string, signInHref: string): void {
  const accountStatus = useAccountStore((s) => s.status);
  const current = useAccountStore((s) => s.current);

  useEffect(() => {
    if (accountStatus === "idle") void accountActions.boot();
  }, [accountStatus]);

  useEffect(() => {
    if (accountStatus === "signed-out" || (accountStatus === "ready" && current === null)) {
      navigate(signInHref, { replace: true });
    }
  }, [accountStatus, current, signInHref]);

  useEffect(() => {
    if (current === null || oauthQuery.length === 0) return;
    void oauthConsentStore.actions.load({ account: current.index, userId: current.user.userId }, oauthQuery);
  }, [current, oauthQuery]);
}

function ConsentContent({ oauthQuery, email, signInHref, ctx }: ConsentBodyProps): ReactElement {
  const state = useOAuthConsentStore((s) => s);
  const allowEnabled = ctx !== null && canAllow(state);
  const cancelDisabled = ctx === null || state.submitting || state.loading;
  const errorText = formatError(state.error, state.errorCode, email);

  if (state.loading || ctx === null) {
    return (
      <p className="oauth-consent__status" role="status">
        Loading authorization request…
      </p>
    );
  }

  return (
    <>
      {state.info !== null && (
        <ClientHeader
          clientName={state.info.name}
          redirectHost={state.info.redirectHost}
          email={email}
          signInHref={signInHref}
        />
      )}
      {errorText !== null && (
        <p className="oauth-consent__error" role="alert">
          {errorText}
        </p>
      )}
      {state.info !== null && (
        <WorkspacePicker
          workspaces={state.workspaces}
          selectedIds={state.selectedIds}
          disabled={state.submitting}
          onToggle={oauthConsentStore.actions.toggleWorkspace}
        />
      )}
      <div className="oauth-consent__actions">
        <button
          type="button"
          className="oauth-consent__btn oauth-consent__btn--cancel"
          disabled={cancelDisabled}
          onClick={() => void oauthConsentStore.actions.cancel(ctx, oauthQuery)}
        >
          Cancel
        </button>
        <button
          type="button"
          className="oauth-consent__btn oauth-consent__btn--allow"
          disabled={!allowEnabled}
          onClick={() => void oauthConsentStore.actions.allow(ctx, oauthQuery)}
        >
          Allow
        </button>
      </div>
    </>
  );
}

/** OAuth 2.1 consent page where the user selects workspaces to grant to an MCP client. */
export function ConsentView(): ReactElement {
  const location = useLocation();
  const current = useAccountStore((s) => s.current);
  const oauthQuery = extractOAuthQuery(location.search);
  const signInHref = `/sign-in?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`;

  useConsentEffects(oauthQuery, signInHref);

  const ctx = current !== null ? { account: current.index, userId: current.user.userId } : null;

  return (
    <main className="oauth-consent">
      <section className="oauth-consent__card" aria-labelledby="oauth-consent-title">
        {oauthQuery.length === 0 ? (
          <p className="oauth-consent__error" role="alert">
            Missing OAuth authorization request.
          </p>
        ) : (
          <ConsentContent
            oauthQuery={oauthQuery}
            email={current?.user.email ?? ""}
            signInHref={signInHref}
            ctx={ctx}
          />
        )}
      </section>
    </main>
  );
}
