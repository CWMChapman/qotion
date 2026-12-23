// Public types of the /ws client (see socket.ts).
import type { UserId, WorkspaceId, WsServerMessage } from "@tn/core/contracts";

export type SocketStatus = "connecting" | "open" | "closed" | "upgrade-required";

/** Every `/ws` event envelope the contracts know (page events, database events, comment events). */
export type SocketEvent = Extract<WsServerMessage, { type: "event" }>;
export type SocketNotice = Extract<WsServerMessage, { type: "notice" }>;

export type SocketEventHandler = (event: SocketEvent) => void;
export type SocketNoticeHandler = (notice: SocketNotice) => void;
export type SocketCaughtUpHandler = () => void;
export type SocketResetHandler = () => void;
export type SocketStatusHandler = (status: SocketStatus) => void;

export type SocketTimer = (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
export type SocketWebSocketFactory = new (url: string) => WebSocket;

export interface SocketOptions {
  /** `/ws` endpoint without the connect query; `account` and `user` are appended here (WsConnectQuery). */
  url: string;
  accountIndex: number;
  userId: UserId;
  workspaceId: WorkspaceId;
  WebSocketImpl?: SocketWebSocketFactory;
  random?: () => number;
  setTimeout?: SocketTimer;
}

export interface Socket {
  subscribe(fn: SocketEventHandler): () => void;
  onNotice(fn: SocketNoticeHandler): () => void;
  onCaughtUp(fn: SocketCaughtUpHandler): () => void;
  onReset(fn: SocketResetHandler): () => void;
  onStatus(fn: SocketStatusHandler): () => void;
  close(): void;
}
