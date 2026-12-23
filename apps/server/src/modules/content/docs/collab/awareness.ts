import { createHash } from "node:crypto";
import { CollabAwarenessUser, type UserId } from "@tn/core/contracts";

/** Awareness client ids one connection may publish for (a provider has one; a few cover a regenerated id). */
export const MAX_OWNED_AWARENESS_IDS = 4;

const COLORS = ["#2e7d32", "#1565c0", "#c62828", "#6a1b9a", "#ef6c00", "#00838f", "#ad1457", "#4e342e"] as const;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export type AwarenessSender = { userId: UserId; userName: string };

/** A stable colour per user for clients that sent none (or an invalid one). */
export function colorFor(userId: UserId): string {
  const byte = createHash("sha256").update(userId).digest()[0] ?? 0;
  return COLORS[byte % COLORS.length] ?? COLORS[0];
}

type States = Map<number, Record<string, unknown>>;

function readUser(state: Record<string, unknown>): { id: unknown; color: unknown } | null {
  const user = state["user"];
  if (typeof user !== "object" || user === null) return null;
  return { id: Reflect.get(user, "id"), color: Reflect.get(user, "color") };
}

export type AwarenessContext = {
  sender: AwarenessSender;
  owned: Set<number>;
  socketId: string;
  docOwners: Map<number, string>;
};

/**
 * Rewrites one inbound awareness update in place. A state survives only when its `user.id` is the connection's
 * user and its client id is one this connection owns (or can still claim, not owned by another live connection);
 * the shown name always comes from the session, never from the client. Removals are kept only for owned client ids.
 */
export function stampAwareness(
  ctx: AwarenessContext,
  update: { states: States; removed: Set<number> },
): void {
  const { sender, owned, socketId, docOwners } = ctx;
  for (const [clientId, state] of update.states) {
    const claimed = readUser(state);
    const owner = docOwners.get(clientId);
    const ownedByOther = owner !== undefined && owner !== socketId;
    const mayOwn = !ownedByOther && (owned.has(clientId) || owned.size < MAX_OWNED_AWARENESS_IDS);
    if (claimed === null || claimed.id !== sender.userId || !mayOwn) {
      update.states.delete(clientId);
      continue;
    }
    owned.add(clientId);
    docOwners.set(clientId, socketId);
    const color = typeof claimed.color === "string" && HEX_COLOR.test(claimed.color) ? claimed.color : colorFor(sender.userId);
    state["user"] = CollabAwarenessUser.parse({ id: sender.userId, name: sender.userName.slice(0, 200), color });
  }
  for (const clientId of update.removed) {
    if (!owned.has(clientId)) update.removed.delete(clientId);
  }
}
