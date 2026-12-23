import type { Meta } from "@tn/core/contracts";
import type { ReactElement } from "react";
import { GoogleMark } from "./GoogleMark.tsx";
import { TestSignInForm } from "./TestSignInForm.tsx";
import type { SignInActions } from "./useSignIn.ts";

export interface SignInOptionsProps {
  meta: Meta | null;
  signIn: SignInActions;
}

/** Google is the only product login; the test form renders only when the server enables it (dev). */
export function SignInOptions({ meta, signIn }: SignInOptionsProps): ReactElement | null {
  if (meta === null) return null;
  const { google, testAuth } = meta.capabilities;
  const { submitting } = signIn;
  return (
    <>
      {google ? (
        <button
          type="button"
          className={testAuth ? "sign-in__google" : "sign-in__google sign-in__google--primary"}
          disabled={submitting}
          aria-busy={submitting}
          onClick={() => void signIn.google()}
        >
          <GoogleMark />
          <span>{submitting ? "Redirecting to Google…" : "Continue with Google"}</span>
        </button>
      ) : null}
      {!google && !testAuth ? (
        <p className="sign-in__hint" role="status">
          Sign-in is not configured on this server.
        </p>
      ) : null}
      {google && testAuth ? (
        <div className="sign-in__divider" aria-hidden="true">
          or
        </div>
      ) : null}
      {testAuth ? <TestSignInForm disabled={submitting} onSubmit={(email, name) => void signIn.test(email, name)} /> : null}
    </>
  );
}
