import { useEffect, type ReactElement } from "react";
import { navigate } from "../../common/routing/index.ts";
import { chooseLandingSlug, readCachedLastWorkspace } from "./lastWorkspaceCache.ts";
import { accountActions } from "./store.ts";
import { useAccountStore } from "./useStore.ts";
import "./SignIn.css";

export function RootRedirect(): ReactElement {
  const status = useAccountStore((s) => s.status);
  const accounts = useAccountStore((s) => s.accounts);
  const current = useAccountStore((s) => s.current);
  const workspaces = useAccountStore((s) => s.workspaces);
  const lastWorkspaceId = useAccountStore((s) => s.lastWorkspaceId);

  useEffect(() => {
    if (status === "idle") {
      void accountActions.boot();
      return;
    }
    if (status === "loading") return;
    if (accounts.length === 0) {
      navigate("/sign-in", { replace: true });
      return;
    }
    // "Signed out" with accounts on the device only means the last URL named a missing one: pick an account.
    if (status === "signed-out") {
      void accountActions.boot();
      return;
    }
    if (current === null) return;
    const slug = chooseLandingSlug({
      workspaces,
      serverLastWorkspaceId: lastWorkspaceId,
      cached: readCachedLastWorkspace(current.user.userId),
    });
    if (slug !== "") {
      navigate(`/u/${current.index}/w/${slug}`, { replace: true });
    }
  }, [status, accounts, current, workspaces, lastWorkspaceId]);

  return (
    <main className="sign-in__status">
      <p>Loading…</p>
    </main>
  );
}
