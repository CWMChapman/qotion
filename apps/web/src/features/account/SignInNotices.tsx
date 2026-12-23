import type { ReactElement } from "react";
import { accountActions } from "./store.ts";

export interface SignInNoticesProps {
  signedOut: boolean;
  error: string | null;
  loading: boolean;
  bootError: string | null;
}

/** The status, error and retry lines above the sign-in buttons. */
export function SignInNotices({ signedOut, error, loading, bootError }: SignInNoticesProps): ReactElement {
  return (
    <>
      {signedOut && error === null ? (
        <p className="sign-in__notice" role="status">
          You have been logged out.
        </p>
      ) : null}
      {error !== null ? (
        <p className="sign-in__error" role="alert">
          {error}
        </p>
      ) : null}
      {loading ? (
        <p className="sign-in__hint" role="status">
          Loading…
        </p>
      ) : null}
      {bootError !== null ? (
        <div className="sign-in__error" role="alert">
          <p>{bootError}</p>
          <button type="button" className="sign-in__retry" onClick={() => void accountActions.boot()}>
            Retry
          </button>
        </div>
      ) : null}
    </>
  );
}
