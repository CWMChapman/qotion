import type { Meta } from "@tn/core/contracts";
import type { ReactElement } from "react";
import { GoogleMark } from "./GoogleMark.tsx";
import { TestSignInForm } from "./TestSignInForm.tsx";
import type { SignInActions } from "./useSignIn.ts";

export interface SignInOptionsProps {
  meta: Meta | null;
  signIn: SignInActions;
}

function GoogleButton({ primary, signIn }: { primary: boolean; signIn: SignInActions }): ReactElement {
  const { submitting } = signIn;
  return (
    <button
      type="button"
      className={primary ? "sign-in__google sign-in__google--primary" : "sign-in__google"}
      disabled={submitting}
      aria-busy={submitting}
      onClick={() => void signIn.google()}
    >
      <GoogleMark />
      <span>{submitting ? "Redirecting to Google…" : "Continue with Google"}</span>
    </button>
  );
}

/** The server's own provider: "Continue with Pocket ID". */
function OidcButton({ name, primary, signIn }: { name: string; primary: boolean; signIn: SignInActions }): ReactElement {
  const { submitting } = signIn;
  return (
    <button
      type="button"
      className={primary ? "sign-in__google sign-in__google--primary" : "sign-in__google"}
      disabled={submitting}
      aria-busy={submitting}
      onClick={() => void signIn.oidc()}
    >
      <span>{submitting ? `Redirecting to ${name}…` : `Continue with ${name}`}</span>
    </button>
  );
}

/** Google and the server's own provider, each when configured; the test form renders only when the server enables it (dev). */
export function SignInOptions({ meta, signIn }: SignInOptionsProps): ReactElement | null {
  if (meta === null) return null;
  const { google, oidc, testAuth } = meta.capabilities;
  const product = google || oidc !== undefined;
  return (
    <>
      {google ? <GoogleButton primary={!testAuth} signIn={signIn} /> : null}
      {oidc === undefined ? null : <OidcButton name={oidc.name} primary={!google && !testAuth} signIn={signIn} />}
      {!product && !testAuth ? (
        <p className="sign-in__hint" role="status">
          Sign-in is not configured on this server.
        </p>
      ) : null}
      {product && testAuth ? (
        <div className="sign-in__divider" aria-hidden="true">
          or
        </div>
      ) : null}
      {testAuth ? <TestSignInForm disabled={signIn.submitting} onSubmit={(email, name) => void signIn.test(email, name)} /> : null}
    </>
  );
}
