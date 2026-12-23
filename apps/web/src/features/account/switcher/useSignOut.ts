import type { UserId } from "@tn/core/contracts";
import { useState } from "react";
import { pendingFor, storedPendingFor, waitForSynced } from "../../../common/offline/pending.ts";
import { navigate, useLocation } from "../../../common/routing/index.ts";
import { holdLocalSignOut, postSignedOut } from "../authChannel.ts";
import { accountActions } from "../store.ts";
import type { ActiveAccount } from "../useStore.ts";
import { switcherActions, switcherStore } from "./store.ts";

/** How long log out waits for unsent changes before asking. */
export const SYNC_WAIT_MS = 3_000;
const STORED_POLL_MS = 100;
const OFFLINE_MESSAGE = "You're offline — logging out needs a connection";

/** Set when nothing was signed out because `needsConfirm` changes would be lost. */
export type SignOutResult = { needsConfirm: number } | null;

export interface SignOutOptions {
  /** The user accepted losing unsynced changes. */
  force?: boolean;
}

export interface SignOutControls {
  signOutError: string | null;
  signingOut: boolean;
  handleSignOut(userId: string, options?: SignOutOptions): Promise<SignOutResult>;
  handleSignOutAll(options?: SignOutOptions): Promise<SignOutResult>;
}

/** The stored `pending: false` is written after the in-memory flag clears, so a synced doc needs a moment here. */
async function settledStoredPending(userId: UserId, deadline: number): Promise<number> {
  let stored = await storedPendingFor(userId);
  while (stored > 0 && pendingFor(userId) === 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, STORED_POLL_MS));
    stored = await storedPendingFor(userId);
  }
  return stored;
}

/** Gives pending changes a moment to reach the server; returns how many are still unsent. */
async function unsyncedAfterWait(userIds: readonly UserId[]): Promise<number> {
  const counts = await Promise.all(
    userIds.map(async (userId) => {
      const deadline = Date.now() + SYNC_WAIT_MS;
      await waitForSynced(userId, SYNC_WAIT_MS);
      const stored = await settledStoredPending(userId, deadline);
      return Math.max(pendingFor(userId), stored);
    }),
  );
  return counts.reduce((sum, n) => sum + n, 0);
}

type SetError = (message: string | null) => void;

interface Attempt {
  userIds: readonly UserId[];
  go: () => Promise<void>;
  failure: string;
  force: boolean;
}

/** Signs out, re-reading the device's accounts on failure, and tells other tabs who is gone. */
async function signOutAndAnnounce({ go, failure }: Attempt, setError: SetError): Promise<readonly { userId: string }[]> {
  const before = switcherStore.getState().accounts;
  try {
    await go();
  } catch {
    setError(failure);
    // Re-read the device's accounts without touching accountStore: boot() would unmount the gate and this menu.
    await switcherActions.load();
  }
  const survivors = switcherStore.getState().accounts;
  // Everyone who is gone now, also after a partly failed "log out of all".
  for (const account of before) {
    if (!survivors.some((a) => a.userId === account.userId)) postSignedOut(account.userId);
  }
  return survivors;
}

/** Active account gone: land on sign-in, or on `/` (which picks a remaining account). */
async function leave(closeMenu: () => void): Promise<void> {
  closeMenu();
  if (switcherStore.getState().accounts.length === 0) {
    navigate("/sign-in?signed_out=1", { replace: true });
    await accountActions.boot();
    return;
  }
  await accountActions.boot();
  navigate("/", { replace: true });
}

/** Log out one account or all of them, then land on sign-in, a remaining account, or the shifted URL. */
export function useSignOut(active: ActiveAccount, closeMenu: () => void): SignOutControls {
  const { pathname, search } = useLocation();
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  /** Another account signed out: later indexes shift down, so re-point the URL at the active user's new index. */
  function followActive(): void {
    const now = switcherStore.getState().accounts.find((a) => a.userId === active.userId);
    if (now !== undefined && now.index !== active.accountIndex) {
      navigate(`${pathname.replace(/^\/u\/\d+\//, `/u/${now.index}/`)}${search}`, { replace: true });
    }
  }

  async function run(attempt: Attempt): Promise<SignOutResult> {
    if (signingOut) return null;
    setSignOutError(null);
    if (!navigator.onLine) {
      setSignOutError(OFFLINE_MESSAGE);
      return null;
    }
    setSigningOut(true);
    const unsynced = attempt.force ? 0 : await unsyncedAfterWait(attempt.userIds);
    if (unsynced > 0) {
      setSigningOut(false);
      return { needsConfirm: unsynced };
    }
    const release = holdLocalSignOut();
    const survivors = await signOutAndAnnounce(attempt, setSignOutError).finally(() => setSigningOut(false));
    try {
      if (survivors.some((a) => a.userId === active.userId)) followActive();
      else await leave(closeMenu);
    } finally {
      release();
    }
    return null;
  }

  return {
    signOutError,
    signingOut,
    handleSignOut: (userId, options) => {
      const find = () => switcherStore.getState().accounts.find((a) => a.userId === userId);
      const target = find();
      if (target === undefined) return Promise.resolve(null);
      // Looked up again at call time: indexes can shift while pending changes are awaited.
      const go = async (): Promise<void> => {
        const now = find();
        if (now !== undefined) await switcherActions.signOut(now.index);
      };
      return run({ userIds: [target.userId], go, failure: "Could not log out. Please try again.", force: options?.force === true });
    },
    handleSignOutAll: (options) =>
      run({
        userIds: switcherStore.getState().accounts.map((a) => a.userId),
        go: () => switcherActions.signOutAll(),
        failure: "Could not log out of all accounts. Please try again.",
        force: options?.force === true,
      }),
  };
}
