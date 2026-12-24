import { useState } from "react";
import { ApiError } from "../../common/api/index.ts";
import { navigate } from "../../common/routing/index.ts";
import { landingAfterSignIn, safeNext } from "./next.ts";
import { accountActions } from "./store.ts";

export const LIMIT_MESSAGE = "This device already has 5 accounts signed in. Log one out, then try again.";

function errorMessage(err: unknown): string {
  if (err instanceof ApiError && err.code === "ACCOUNT_LIMIT") return LIMIT_MESSAGE;
  if (err instanceof Error) return err.message;
  return "Sign-in failed. Please try again.";
}

export interface SignInActions {
  submitting: boolean;
  submitError: string | null;
  google(): Promise<void>;
  oidc(): Promise<void>;
  test(email: string, name: string): Promise<void>;
}

/** Sign-in submit state and handlers; `nextParam` is the raw (unsafe) `?next=` value. */
export function useSignIn(nextParam: string | null): SignInActions {
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  async function run(go: () => Promise<void>): Promise<void> {
    setSubmitError(null);
    setSubmitting(true);
    try {
      await go();
    } catch (err) {
      setSubmitError(errorMessage(err));
      setSubmitting(false);
    }
  }

  return {
    submitting,
    submitError,
    google: () => run(async () => window.location.assign(await accountActions.signInGoogle(safeNext(nextParam)))),
    oidc: () => run(async () => window.location.assign(await accountActions.signInOidc(safeNext(nextParam)))),
    test: (email, name) =>
      run(async () => {
        const result = await accountActions.signInTest(email, name);
        navigate(landingAfterSignIn({ next: nextParam, ...result }), { replace: true });
      }),
  };
}
