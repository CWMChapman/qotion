// What this tab does when an account's session ends somewhere else.
import type { DeviceAccount, UserId, WorkspaceId } from "@tn/core/contracts";
import { closeUserResources, isUserWiped, markUserWiped } from "../../common/offline/db.ts";
import { lockUser, unlockUser } from "../../common/offline/sessionLock.ts";
import { getSocket } from "../../common/realtime/index.ts";
import { navigate } from "../../common/routing/index.ts";
import type { AccountApi } from "./api.ts";
import { isSigningOutHere } from "./authChannel.ts";

/** The part of the account store this needs (declared here so the two files do not import each other). */
export interface SessionContext {
  apiClient: Pick<AccountApi, "listAccounts">;
  getState: () => {
    status: string;
    accounts: readonly DeviceAccount[];
    current: { index: number; user: DeviceAccount } | null;
    workspace: { workspace: { id: WorkspaceId } } | null;
  };
  setState: (patch: { accounts: readonly DeviceAccount[] }) => void;
  subscribe: (listener: () => void) => () => void;
  /** Loads the device's accounts again, as on app start. */
  reboot: () => Promise<void>;
}

/** `/u/:n/…` pages show one account's data; other pages (sign-in, invite) are left where they are. */
const ACCOUNT_PATH_RE = /^\/u\/\d+(?=\/)/;

export async function runSignedOut(ctx: SessionContext, userId: UserId): Promise<void> {
  // The signing-out tab deleted the database: late writers here must not create it again.
  markUserWiped(userId);
  // A log out elsewhere is not an expiry: drop any "sign in again" prompt this tab raised first.
  unlockUser(userId);
  await closeUserResources(userId).catch(() => undefined);
  const { current, accounts } = ctx.getState();
  if (current !== null && current.user.userId === userId) {
    await ctx.reboot();
    // With no account left the gate redirects to sign-in; otherwise `/` picks a remaining one.
    const hasAccount = ctx.getState().current !== null;
    if (hasAccount && ACCOUNT_PATH_RE.test(window.location.pathname)) navigate("/", { replace: true });
    return;
  }
  if (current === null || !accounts.some((a) => a.userId === userId)) return;
  // Another account left: later indexes shift down, so re-point the URL at the active user's new index.
  const next = await ctx.apiClient.listAccounts().catch(() => null);
  const now = next?.find((a) => a.userId === current.user.userId);
  if (next === null || now === undefined) return;
  ctx.setState({ accounts: next });
  if (now.index !== current.index) {
    const { pathname, search } = window.location;
    navigate(`${pathname.replace(ACCOUNT_PATH_RE, `/u/${now.index}`)}${search}`, { replace: true });
  }
}

/** A drop seen while the server was unreachable is re-checked on `connecting`, at most this often. */
const RECHECK_MS = 15_000;

/**
 * An expired or revoked session closes `/ws` (4401) and the socket starts reconnecting; re-check the device's
 * accounts once per drop, and again until a check gets an answer. A user the server no longer lists is locked
 * (local edits kept, sign in again), never wiped: a log out arrives through `authChannel` instead.
 */
export function watchSession(ctx: SessionContext): void {
  let stop: (() => void) | null = null;
  let watched: string | null = null;
  /** Re-runs the current account's check after one that got no answer. */
  let recheck: (() => void) | null = null;
  const watch = (): void => {
    const { status, current, workspace } = ctx.getState();
    if (status !== "ready" || current === null || workspace === null) return;
    const { userId, email } = current.user;
    const key = `${current.index}|${userId}|${workspace.workspace.id}`;
    if (key === watched) return;
    watched = key;
    stop?.();
    let wasOpen = false;
    let unanswered = false;
    let checkedAt = 0;
    const check = (): void => {
      checkedAt = Date.now();
      void ctx.apiClient
        .listAccounts()
        .then((list) => {
          // An unreachable server answers from the remembered list, which has no emails: not an answer.
          if (navigator.onLine === false || list.find((a) => a.userId === userId)?.email === "") return undefined;
          unanswered = false;
          if (isSigningOutHere() || isUserWiped(userId) || list.some((a) => a.userId === userId)) return undefined;
          lockUser(userId, email);
          return ctx.reboot();
        })
        .catch(() => undefined);
    };
    recheck = () => {
      if (unanswered) check();
    };
    stop = getSocket(current.index, userId, workspace.workspace.id).onStatus((socketStatus) => {
      if (socketStatus === "open") {
        wasOpen = true;
        unanswered = false;
      } else if (wasOpen) {
        wasOpen = false;
        unanswered = true;
        check();
      } else if (socketStatus === "connecting" && unanswered && Date.now() - checkedAt >= RECHECK_MS) {
        check();
      }
    });
  };
  if (typeof window !== "undefined") window.addEventListener("online", () => recheck?.());
  ctx.subscribe(watch);
}
