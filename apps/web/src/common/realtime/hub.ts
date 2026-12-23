// One /ws socket per (account, user, workspace) per tab (SKILL §9). Each tab is its own JS realm, so the map is
// per tab; a terminal close drops the entry so a later call dials a fresh socket.
import type { UserId, WorkspaceId } from "@tn/core/contracts";
import { forgetSource, reportReachable, reportUnreachable } from "../offline/connectivity.ts";
import { createSocket, type Socket } from "./socket.ts";

const sockets = new Map<string, Socket>();
/** Sockets that were open and have not got back. All of them share the one "ws" reachability source. */
const reconnecting = new Set<Socket>();

function socketKey(accountIndex: number, userId: UserId, workspaceId: WorkspaceId): string {
  return `${accountIndex}|${userId}|${workspaceId}`;
}

function socketUrl(): string {
  if (typeof window === "undefined") {
    throw new Error("realtime: getSocket needs a browser window");
  }
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws`;
}

export function getSocket(accountIndex: number, userId: UserId, workspaceId: WorkspaceId): Socket {
  const key = socketKey(accountIndex, userId, workspaceId);
  const existing = sockets.get(key);
  if (existing !== undefined) return existing;

  const socket = createSocket({ url: socketUrl(), accountIndex, userId, workspaceId });
  sockets.set(key, socket);
  // The first dial is not a failure: a slow handshake must not read as an unreachable server.
  let wasOpen = false;
  socket.onStatus((status) => {
    if (status === "open") {
      wasOpen = true;
      reconnecting.delete(socket);
      reportReachable("ws");
    } else if (status === "connecting") {
      if (!wasOpen) return;
      reconnecting.add(socket);
      reportUnreachable("ws");
    } else {
      reconnecting.delete(socket);
      if (reconnecting.size === 0) forgetSource("ws");
      if (sockets.get(key) === socket) sockets.delete(key);
    }
  });
  return socket;
}
