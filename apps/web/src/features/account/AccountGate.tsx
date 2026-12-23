import { useEffect, type ReactElement, type ReactNode } from "react";
import { Link, navigate, useLocation } from "../../common/routing/index.ts";
import { accountActions } from "./store.ts";
import { useAccountStore } from "./useStore.ts";
import "./SignIn.css";

export interface AccountGateProps {
  n: string | number;
  slug: string;
  children: ReactNode;
}

export function AccountGate({ n, slug, children }: AccountGateProps): ReactElement {
  const location = useLocation();
  const status = useAccountStore((s) => s.status);
  const current = useAccountStore((s) => s.current);
  const workspace = useAccountStore((s) => s.workspace);
  const error = useAccountStore((s) => s.error);
  const accounts = useAccountStore((s) => s.accounts);
  const accountIndex = Number(n);

  const validIndex = /^\d+$/.test(String(n));

  useEffect(() => {
    if (validIndex) void accountActions.enterWorkspace(accountIndex, slug);
  }, [validIndex, accountIndex, slug]);

  useEffect(() => {
    if (validIndex && status === "signed-out") {
      // A URL for an account this device does not have (yet): offer to add it and keep the destination.
      const next = encodeURIComponent(location.pathname + location.search + window.location.hash);
      const add = accounts.length > 0 ? "&add=1" : "";
      navigate(`/sign-in?next=${next}${add}`, { replace: true });
    }
  }, [validIndex, status, accounts.length, location.pathname, location.search]);

  if (validIndex && status === "signed-out") {
    return (
      <main className="sign-in__status" role="status">
        <p>Taking you to sign-in…</p>
      </main>
    );
  }

  if (!validIndex || status === "not-found") {
    return (
      <main className="sign-in__status" role="status">
        <h1>Workspace not found</h1>
        <p>It may have been deleted, or you may no longer have access.</p>
        <Link to="/" className="sign-in__link">Go home</Link>
      </main>
    );
  }

  if (status === "error") {
    return (
      <main className="sign-in__status">
        <h1>Could not load</h1>
        <p role="alert">{error ?? "Something went wrong."}</p>
        <button type="button" className="sign-in__retry" onClick={() => void accountActions.enterWorkspace(accountIndex, slug)}>
          Retry
        </button>
      </main>
    );
  }

  if (
    status === "ready" &&
    current !== null &&
    current.index === accountIndex &&
    workspace !== null &&
    workspace.workspace.slug === slug
  ) {
    return <>{children}</>;
  }

  return (
    <main className="sign-in__status" role="status" aria-live="polite" aria-busy="true">
      <p>Loading your workspace…</p>
    </main>
  );
}
