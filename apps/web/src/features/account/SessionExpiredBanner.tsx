import { useEffect, useState, useSyncExternalStore, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { storedPendingFor, subscribePending } from "../../common/offline/pending.ts";
import { lockedUsers, onLockChange, unlockUser, type LockedUser } from "../../common/offline/sessionLock.ts";
import { wipeUser } from "../../common/offline/wipe.ts";
import { navigate, useLocation } from "../../common/routing/index.ts";
import { ConfirmDialog } from "../../common/ui/index.ts";
import { accountActions, accountStore } from "./store.ts";
import "./SessionExpiredBanner.css";

function signInAgain(pathname: string, search: string): void {
  // Already on sign-in: keep the destination it holds.
  if (pathname === "/sign-in") return;
  const add = accountStore.getState().accounts.length > 0 ? "&add=1" : "";
  navigate(`/sign-in?next=${encodeURIComponent(pathname + search + window.location.hash)}${add}`);
}

async function discard(userId: LockedUser["userId"]): Promise<void> {
  const wasShown = accountStore.getState().current?.user.userId === userId;
  await wipeUser(userId);
  unlockUser(userId);
  if (wasShown) await accountActions.boot();
}

function ExpiredRow({ user }: { user: LockedUser }): ReactElement {
  const location = useLocation();
  const [count, setCount] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const who = user.email === "" ? "your account" : user.email;

  useEffect(() => {
    let live = true;
    const read = (): void => {
      void storedPendingFor(user.userId).then((n) => {
        if (live) setCount(n);
      });
    };
    read();
    const unsubscribe = subscribePending(read);
    return () => {
      live = false;
      unsubscribe();
    };
  }, [user.userId]);

  const what = count === 0 ? "unsynced changes" : `${count} unsynced ${count === 1 ? "change" : "changes"}`;

  return (
    <>
      <div className="session-expired" role="alert">
        <span className="session-expired__text">
          Your session for {who} expired. Sign in again to send {what} — they are kept on this device.
        </span>
        <span className="session-expired__actions">
          <button type="button" className="btn-primary" onClick={() => signInAgain(location.pathname, location.search)}>
            Sign in again
          </button>
          <button type="button" className="btn-ghost" onClick={() => setConfirming(true)}>
            Discard changes
          </button>
        </span>
      </div>
      {/* Outside the bar: its transform would trap a fixed backdrop, and a dialog is not part of the alert. */}
      {confirming &&
        createPortal(
          <ConfirmDialog
            title="Discard changes"
            description={`Delete ${who}'s unsynced changes from this device?`}
            confirmLabel="Discard"
            danger
            onCancel={() => setConfirming(false)}
            onConfirm={() => {
              setConfirming(false);
              void discard(user.userId);
            }}
          />,
          document.body,
        )}
    </>
  );
}

/** A non-modal bar per account whose session ended without a log out. Shown on every route. */
export function SessionExpiredBanner(): ReactElement | null {
  const users = useSyncExternalStore(onLockChange, lockedUsers);
  if (users.length === 0) return null;
  return (
    <div className="session-expired-stack">
      {users.map((user) => (
        <ExpiredRow key={user.userId} user={user} />
      ))}
    </div>
  );
}
