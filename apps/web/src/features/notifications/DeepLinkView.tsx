import { useEffect, type ReactElement } from "react";
import {
  isSameOriginPath,
  NotificationId,
  type NotificationItem,
  UserId,
  WorkspacesResponse,
} from "@tn/core/contracts";
import { api } from "../../common/api/index.ts";
import { navigate as routerNavigate } from "../../common/routing/index.ts";
import { notificationsApi } from "./api.ts";
import { buildNotificationTarget } from "./components/InboxPanel.tsx";
import { notificationsStore } from "./useStore.ts";
import { randomUuid } from "../../common/id/randomUuid.ts";

export interface DeepLinkDeps {
  indexFor?: (userId: UserId) => Promise<number | null> | number | null;
  fetchNotification?: (
    account: number,
    userId: UserId,
    notificationId: NotificationId,
  ) => Promise<NotificationItem>;
  markRead?: (account: number, userId: UserId, item: NotificationItem) => Promise<void>;
  navigate?: (to: string, opts?: { replace?: boolean }) => void;
  onToast?: (message: string) => void;
}

export interface DeepLinkViewProps {
  notificationId: string;
  userIdParam: string | null;
  pathname?: string;
  search?: string;
  hash?: string;
  deps?: DeepLinkDeps;
}

async function defaultIndexFor(userId: UserId): Promise<number | null> {
  await api().accounts.list();
  return api().accounts.indexFor(userId);
}

async function defaultMarkRead(account: number, userId: UserId, item: NotificationItem): Promise<void> {
  try {
    const res = await api().client.get("/api/v1/workspaces", WorkspacesResponse, { account, userId });
    const ws = res.workspaces.find((w) => w.slug === item.workspaceSlug);
    if (ws === undefined) return;
    await notificationsApi.markRead({ account, userId, workspaceId: ws.id }, { ids: [item.id] }, randomUuid());
  } catch {
    // Best-effort mark read on deep-link navigation.
  }
}

function safeNextPath(pathname?: string, search?: string, hash?: string): string {
  const rawPath = pathname ?? (typeof window !== "undefined" ? window.location.pathname : "/");
  const rawSearch = search ?? (typeof window !== "undefined" ? window.location.search : "");
  const rawHash = hash ?? (typeof window !== "undefined" ? window.location.hash : "");
  const full = `${rawPath}${rawSearch}${rawHash}`;
  return isSameOriginPath(full) ? full : "/";
}

function resolvedDeps(deps?: DeepLinkDeps): Required<DeepLinkDeps> {
  return {
    indexFor: deps?.indexFor ?? defaultIndexFor,
    fetchNotification:
      deps?.fetchNotification ??
      ((account: number, userId: UserId, id: NotificationId) => notificationsApi.get({ account, userId }, id)),
    markRead: deps?.markRead ?? defaultMarkRead,
    navigate: deps?.navigate ?? routerNavigate,
    onToast: deps?.onToast ?? ((msg: string) => notificationsStore.actions.setToast(msg)),
  };
}

async function resolveDeepLink(params: {
  notificationId: string;
  userIdParam: string | null;
  pathname?: string;
  search?: string;
  hash?: string;
  deps?: DeepLinkDeps;
  isCancelled: () => boolean;
}): Promise<void> {
  const { indexFor, fetchNotification, markRead, navigate, onToast } = resolvedDeps(params.deps);

  const parsedId = NotificationId.safeParse(params.notificationId);
  const parsedUser = UserId.safeParse(params.userIdParam);
  if (!parsedId.success || !parsedUser.success) {
    navigate("/", { replace: true });
    return;
  }

  const accountIndex = await indexFor(parsedUser.data);
  if (params.isCancelled()) return;
  if (accountIndex === null) {
    const next = encodeURIComponent(safeNextPath(params.pathname, params.search, params.hash));
    navigate(`/sign-in?next=${next}`, { replace: true });
    return;
  }
  try {
    const item = await fetchNotification(accountIndex, parsedUser.data, parsedId.data);
    if (params.isCancelled()) return;
    if (item.readAt === null) void markRead(accountIndex, parsedUser.data, item);
    navigate(buildNotificationTarget(accountIndex, item), { replace: true });
  } catch {
    if (params.isCancelled()) return;
    onToast("Notification not found");
    navigate("/", { replace: true });
  }
}

/** Resolves a device-independent `/n/<id>?u=<userId>` deep link to the local account's workspace page. */
export function DeepLinkView({ notificationId, userIdParam, pathname, search, hash, deps }: DeepLinkViewProps): ReactElement {
  useEffect(() => {
    let cancelled = false;
    void resolveDeepLink({
      notificationId,
      userIdParam,
      pathname,
      search,
      hash,
      deps,
      isCancelled: () => cancelled,
    });
    return () => {
      cancelled = true;
    };
  }, [notificationId, userIdParam, pathname, search, hash, deps]);

  return (
    <main role="status" aria-live="polite" aria-busy="true">
      <p>Opening notification…</p>
    </main>
  );
}
