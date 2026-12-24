import { useEffect, useState, type ReactElement } from "react";
import { useLocation } from "../../common/routing/index.ts";
import { landingAfterSignIn, navigateAfterSignIn, oauthResumePath } from "./next.ts";
import { SignInNotices } from "./SignInNotices.tsx";
import { accountActions } from "./store.ts";
import { SignInOptions } from "./SignInOptions.tsx";
import { useSignIn, LIMIT_MESSAGE, type SignInActions } from "./useSignIn.ts";
import { useAccountStore } from "./useStore.ts";
import "./SignIn.css";

const GOOGLE_MESSAGE = "Google sign-in didn't work. Please try again.";
const OIDC_MESSAGE = "Sign-in didn't work. If your email already has an account here, sign in the way you did before. Otherwise ask whoever runs this server.";

function queryErrorMessage(code: string | null): string | null {
  if (code === null) return null;
  if (code === "account_limit") return LIMIT_MESSAGE;
  if (code === "google") return GOOGLE_MESSAGE;
  if (code === "oidc") return OIDC_MESSAGE;
  return "Something went wrong signing you in. Please try again.";
}

function readQuery(search: string): { nextParam: string | null; signedOut: boolean; queryError: string | null } {
  const query = new URLSearchParams(search);
  return {
    nextParam: query.get("next") ?? oauthResumePath(search),
    signedOut: query.get("signed_out") === "1",
    queryError: queryErrorMessage(query.get("error")),
  };
}

function useSignInActions(nextParam: string | null): SignInActions {
  const base = useSignIn(nextParam);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  if (nextParam === null || !nextParam.startsWith("/api/")) {
    return base;
  }

  return {
    submitting: base.submitting || submitting,
    submitError: submitError ?? base.submitError,
    google: base.google,
    oidc: base.oidc,
    test: async (email, name) => {
      setSubmitError(null);
      setSubmitting(true);
      try {
        const result = await accountActions.signInTest(email, name);
        navigateAfterSignIn(landingAfterSignIn({ next: nextParam, ...result }));
      } catch (err) {
        setSubmitError(err instanceof Error ? err.message : "Sign-in failed. Please try again.");
        setSubmitting(false);
      }
    },
  };
}

/** Sign-in page: Google and the server's own provider are the product logins; the test form is dev-only. */
export function SignInView(): ReactElement {
  const location = useLocation();
  const meta = useAccountStore((s) => s.meta);
  const status = useAccountStore((s) => s.status);
  const bootError = useAccountStore((s) => s.error);
  const { nextParam, signedOut, queryError } = readQuery(location.search);
  const signIn = useSignInActions(nextParam);
  const displayError = signIn.submitError ?? queryError;

  useEffect(() => {
    if (meta === null && status !== "loading" && status !== "error") void accountActions.boot();
  }, [meta, status]);

  const loading = meta === null && status !== "error";
  const unreachable = meta === null && status === "error" ? (bootError ?? "Could not reach the server.") : null;

  return (
    <main className="sign-in">
      <section className="sign-in__card" aria-labelledby="sign-in-title">
        <div className="sign-in__brand">
          <span className="sign-in__logo" aria-hidden="true">
            Q
          </span>
          <span className="sign-in__wordmark">Qotion</span>
        </div>
        <h1 className="sign-in__title" id="sign-in-title">
          Sign in to your workspace
        </h1>
        <p className="sign-in__subtitle">Notes and databases for your team.</p>
        <SignInNotices
          signedOut={signedOut}
          error={displayError}
          loading={loading}
          bootError={unreachable}
        />
        <SignInOptions meta={meta} signIn={signIn} />
      </section>
    </main>
  );
}
