import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Meta, type DeviceAccount, type UserId } from "@tn/core/contracts";
import "../styles/tokens.css";
import "../styles/base.css";
import "../styles/mobile.css";
import "../styles/touch.css";
import "../styles/touch-icons.css";
import { api, configureApi } from "../common/api/index.ts";
import { startViewportInsets } from "../common/layout/viewportInsets.ts";
import { startOutboxFlusher, type OutboxFlusher } from "../common/offline/flush.ts";
import { installReadCache } from "../common/offline/read-cache.ts";
import { createRevocationHandler, probeWorkspaceAccess } from "../common/offline/revocation.ts";
import { isLocked, lockedUsers, lockUser, onLockChange, unlockUser } from "../common/offline/sessionLock.ts";
import { retryPendingWipes } from "../common/offline/wipe.ts";
import { getSocket } from "../common/realtime/index.ts";
import { installScopeGuard, navigate } from "../common/routing/index.ts";
import { initTheme } from "../common/theme/index.ts";
import { accountStore, SessionExpiredBanner } from "../features/account/index.ts";
import { OfflineIndicator, UpdateBanner } from "../features/offline/index.ts";
import { App } from "./App.tsx";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { checkMinClientVersion, registerServiceWorker } from "./sw/register.ts";
import "./rowMenuWiring.tsx";

initTheme(window);
configureApi({
  fetch: globalThis.fetch.bind(globalThis),
  onAccountMoved: (from, to) =>
    navigate(location.pathname.replace(`/u/${from}/`, `/u/${to}/`) + location.search, { replace: true }),
  onAccountLost: (userId) => {
    lockUser(userId);
    navigate("/sign-in?next=" + encodeURIComponent(location.pathname + location.search + location.hash));
  },
});
installReadCache(api().client);

const revocation = createRevocationHandler({
  probe: (userId, workspaceId) =>
    probeWorkspaceAccess(userId, workspaceId, { client: api().client, accounts: api().accounts, wipeUncached: true }),
  onGone: ({ userId, workspaceId }) => accountStore.actions.workspaceLost(userId, workspaceId),
  currentWorkspaces: () => {
    const { current, workspace } = accountStore.getState();
    return current === null || workspace === null ? [] : [{ userId: current.user.userId, workspaceId: workspace.workspace.id }];
  },
});

/** Replays the user's pending doc edits through a headless provider (loaded on demand: it pulls in the editor stack). */
async function syncDocs(userId: UserId): Promise<void> {
  const [{ HocuspocusProvider }, { syncPendingDocs }, { collabUrl }] = await Promise.all([
    import("@hocuspocus/provider"),
    import("../features/editor/offline/pending-sync.ts"),
    import("../features/editor/collab/createProvider.ts"),
  ]);
  const account = api().accounts.indexFor(userId);
  if (account === null) return;
  await syncPendingDocs({
    userId,
    providerFactory: ({ pageId, document, editorSchemaVersion }) =>
      new HocuspocusProvider({ url: collabUrl({ account, userId, editorSchemaVersion }), name: pageId, document }),
  });
}

let flusher: OutboxFlusher | null = null;
let flusherUsers = "";

/** One flusher for every account signed in on this device; restarted when that set changes. */
function ensureFlusher(userIds: readonly UserId[]): OutboxFlusher | null {
  const key = [...userIds].sort().join(",");
  if (key === flusherUsers) return flusher;
  flusher?.stop();
  flusherUsers = key;
  flusher = userIds.length === 0 ? null : startOutboxFlusher({ client: api().client, userIds });
  return flusher;
}

function flushAll(userId: UserId): void {
  void ensureFlusher(knownUserIds())?.flushNow();
  void syncDocs(userId).catch((err: unknown) => console.error("pending doc sync failed", err));
}

function knownUserIds(): UserId[] {
  return accountStore.getState().accounts.map((a) => a.userId);
}

const wiredSockets = new WeakSet<object>();

/** Flush and sync when the workspace socket opens; probe access on a reset (a 404 wipes the workspace and leaves it). */
function wireSocket(): void {
  const { current, workspace, status } = accountStore.getState();
  if (status !== "ready" || current === null || workspace === null) return;
  const { userId } = current.user;
  const socket = getSocket(current.index, userId, workspace.workspace.id);
  if (wiredSockets.has(socket)) return;
  wiredSockets.add(socket);
  socket.onStatus((s) => {
    if (s === "open") flushAll(userId);
  });
  socket.onReset(() => void revocation.onReset({ reason: "access_changed" }));
  socket.onNotice((notice) => {
    if (notice.notice === "workspace.updated") void accountStore.actions.refreshWorkspace(notice.workspaceId);
  });
}

/** The account list each lock was taken under: only a newer list proves the user signed in again. */
const listAtLock = new Map<UserId, readonly DeviceAccount[]>();

function noteLocks(): void {
  const { accounts } = accountStore.getState();
  for (const { userId, email } of lockedUsers()) {
    if (!listAtLock.has(userId)) listAtLock.set(userId, accounts);
    // A 401 carries no address; the banner names the account from the list this tab still has.
    const known = accounts.find((a) => a.userId === userId)?.email;
    if (email === "" && known !== undefined && known !== "") lockUser(userId, known);
  }
  for (const userId of listAtLock.keys()) if (!isLocked(userId)) listAtLock.delete(userId);
}

/** Signing in again as a locked user replays their outbox and pending docs. */
function resumeLocked(): void {
  const { current, accounts, status } = accountStore.getState();
  if (status !== "ready" || current === null || navigator.onLine === false) return;
  const { userId } = current.user;
  // A remembered list (server unreachable) has no emails: it does not prove a sign-in.
  if (current.user.email === "" || !isLocked(userId) || listAtLock.get(userId) === accounts) return;
  unlockUser(userId);
  flushAll(userId);
}

function bootOffline(): void {
  void retryPendingWipes();
  void registerServiceWorker().catch((err: unknown) => console.error("service worker registration failed", err));
  void checkMinClientVersion(() => api().client.getUnpinned("/api/v1/meta", Meta));
  onLockChange(noteLocks);
  // Locks left by an earlier load need a baseline too.
  noteLocks();
  accountStore.subscribe(() => {
    ensureFlusher(knownUserIds());
    wireSocket();
    resumeLocked();
  });
  void revocation.onBoot();
}

const rootElement = document.getElementById("root");
if (rootElement === null) {
  throw new Error("#root element missing from index.html");
}

bootOffline();
installScopeGuard();
startViewportInsets(window);
// iOS Safari applies `:active` only while the document has a touch listener.
document.addEventListener("touchstart", () => {}, { passive: true });

createRoot(rootElement).render(
  <StrictMode>
    <ErrorBoundary>
      <UpdateBanner />
      <OfflineIndicator />
      <SessionExpiredBanner />
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
