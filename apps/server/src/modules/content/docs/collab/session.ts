import type { Hocuspocus } from "@hocuspocus/server";
import type { WebSocket } from "ws";
import { closeSocket } from "./enforce.ts";
import { CLOSE_RATE_LIMITED, CLOSE_TOO_BIG, MAX_PAYLOAD_BYTES, createInboundBudget } from "./limits.ts";
import type { Registry } from "./registry.ts";
import type { SocketSession } from "./routes.ts";
import type { CollabContext, SocketInfo } from "./types.ts";
import type { UpgradeInfo } from "./upgrade.ts";

const MESSAGE_TOO_BIG = { code: CLOSE_TOO_BIG, reason: "message-too-big" };
const RATE_LIMITED = { code: CLOSE_RATE_LIMITED, reason: "rate-limited" };

export type AcceptDeps = {
  hocuspocus: Hocuspocus<CollabContext>;
  registry: Registry;
  maxSocketsPerUser: number;
};

/** Takes an upgraded socket: counts it against the user's cap, then hands its frames to Hocuspocus. */
export function createAcceptor({ hocuspocus, registry, maxSocketsPerUser }: AcceptDeps) {
  return function accept(socket: WebSocket, request: Request, up: UpgradeInfo): SocketSession | null {
    const info: SocketInfo = { socket, userId: up.userId, sessionId: up.sessionId, claims: new Set() };
    if (!registry.addSocket(info, maxSocketsPerUser)) {
      socket.close(CLOSE_RATE_LIMITED, "too-many-sockets");
      return null;
    }
    const context: CollabContext = { kind: "socket", ...up, info };
    const client = hocuspocus.handleConnection(socket, request, context);
    // Wall-clock windows: the business clock (`deps.now`) may be pinned and must not freeze the budget.
    const budget = createInboundBudget(() => performance.now());
    return {
      message(data) {
        if (data.byteLength > MAX_PAYLOAD_BYTES) return closeSocket(registry, info, MESSAGE_TOO_BIG);
        if (!budget.take(data.byteLength)) return closeSocket(registry, info, RATE_LIMITED);
        client.handleMessage(data);
      },
      close(code, reason) {
        client.handleClose({ code, reason });
        registry.removeSocket(info);
      },
    };
  };
}
