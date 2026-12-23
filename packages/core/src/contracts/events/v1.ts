import { z } from "zod";
import { UserId, WorkspaceId } from "../ids.ts";
import { COMMENT_EVENT_FIELDS, CommentEvent, WsNotice } from "./comment-events.ts";
import { DB_EVENT_FIELDS, DbEvent } from "./db-events.ts";
import { ENVELOPE } from "./envelope.ts";
import { EXAMPLE_ENVELOPE, EXAMPLE_FIELDS, EX } from "./examples.ts";
import { PAGE_EVENT_FIELDS } from "./page-events.ts";

// /ws protocol 1. Everything here is wire-forever: new message types and optional fields are additive, a
// breaking change is a new PROTOCOL and older clients get `upgrade_required`.
export const PROTOCOL = 1;

export {
  DB_EVENT_EXAMPLE_FIELDS,
  DB_EVENT_FIELDS,
  DbEvent,
  type DbEventName,
  LINKED_VIEW_EXAMPLE_FIELDS,
  LINKED_VIEW_MESSAGE,
  WsCollectionTemplatesChanged,
  WsCollectionUpdated,
  WsPropertyCreated,
  WsPropertyDeleted,
  WsPropertyUpdated,
  WsRowCreated,
  WsRowMoved,
  WsRowUpdated,
  WsViewCreated,
  WsViewDeleted,
  WsViewUpdated,
  linkedViewHasNoView,
} from "./db-events.ts";

const Seq = z.number().int().min(0);

export const WsConnectQuery = z
  .object({ account: z.coerce.number().int().min(0).max(4), user: UserId })
  .meta({
    id: "WsConnectQuery",
    description: "Query of the /ws WebSocket upgrade; invalid values are rejected with 400 before upgrade",
    examples: [{ account: 0, user: EX.userId }],
  });
export type WsConnectQuery = z.infer<typeof WsConnectQuery>;

export const WsHello = z
  .object({
    type: z.literal("hello"),
    protocol: z.number().int().min(1),
    workspaceId: WorkspaceId,
    since: Seq.nullable(),
    epoch: z.string().max(64).nullable(),
  })
  .meta({
    id: "WsHello",
    description: "First client message: asks for events after `since` in the given workspace and epoch",
    examples: [{ type: "hello", protocol: PROTOCOL, workspaceId: EX.workspaceId, since: 41, epoch: "e1" }],
  });

export const WsPing = z
  .object({ type: z.literal("ping") })
  .meta({ id: "WsPing", description: "Client keep-alive; the server answers `pong`", examples: [{ type: "ping" }] });

export const WsClientMessage = z.discriminatedUnion("type", [WsHello, WsPing]).meta({
  id: "WsClientMessage",
  description: "Messages a client sends on /ws",
  examples: [{ type: "ping" }],
});
export type WsClientMessage = z.infer<typeof WsClientMessage>;

export const WsCaughtUp = z
  .object({ type: z.literal("caught_up"), seq: Seq, epoch: z.string().max(64) })
  .meta({
    id: "WsCaughtUp",
    description: "Replay finished; live events follow with `prev` chained from this seq",
    examples: [{ type: "caught_up", seq: 41, epoch: "e1" }],
  });

export const WsReset = z
  .object({ type: z.literal("reset"), reason: z.enum(["epoch", "too_far", "access_changed", "server"]) })
  .meta({
    id: "WsReset",
    description: "The client must drop its cursor and refetch the visible screen",
    examples: [{ type: "reset", reason: "access_changed" }],
  });

export const WsUpgradeRequired = z
  .object({ type: z.literal("upgrade_required"), minProtocol: z.number().int().min(1) })
  .meta({
    id: "WsUpgradeRequired",
    description: "The client protocol is too old; it must reload and stop reconnecting",
    examples: [{ type: "upgrade_required", minProtocol: 2 }],
  });

export const WsPong = z
  .object({ type: z.literal("pong") })
  .meta({ id: "WsPong", description: "Answer to `ping`", examples: [{ type: "pong" }] });

export const WsError = z
  .object({ type: z.literal("error"), code: z.string().max(64) })
  .meta({ id: "WsError", description: "A protocol error before the socket closes", examples: [{ type: "error", code: "VALIDATION_FAILED" }] });


function example<N extends keyof typeof EXAMPLE_FIELDS>(event: N) {
  return { ...EXAMPLE_ENVELOPE, event, ...EXAMPLE_FIELDS[event] };
}

const F = PAGE_EVENT_FIELDS;
export const WsPageCreated = z
  .object({ ...ENVELOPE, event: z.literal("page.created"), ...F["page.created"] })
  .meta({ id: "WsPageCreated", description: "A page was created in a team the recipient can see", examples: [example("page.created")] });
export const WsPageUpdated = z
  .object({ ...ENVELOPE, event: z.literal("page.updated"), ...F["page.updated"] })
  .meta({ id: "WsPageUpdated", description: "A page title or icon changed", examples: [example("page.updated")] });
export const WsPageMoved = z
  .object({ ...ENVELOPE, event: z.literal("page.moved"), ...F["page.moved"] })
  .meta({ id: "WsPageMoved", description: "A page and its subtree moved; `teamId` is the destination team", examples: [example("page.moved")] });
export const WsPageLeft = z
  .object({ ...ENVELOPE, event: z.literal("page.left"), ...F["page.left"] })
  .meta({
    id: "WsPageLeft",
    description: "Ids only: pages moved out of a team the recipient can see into one they cannot; `teamId` is the source team",
    examples: [example("page.left")],
  });
export const WsPageTrashed = z
  .object({ ...ENVELOPE, event: z.literal("page.trashed"), ...F["page.trashed"] })
  .meta({ id: "WsPageTrashed", description: "A page subtree was moved to the trash", examples: [example("page.trashed")] });
export const WsPageRestored = z
  .object({ ...ENVELOPE, event: z.literal("page.restored"), ...F["page.restored"] })
  .meta({ id: "WsPageRestored", description: "A trashed page subtree was restored", examples: [example("page.restored")] });
export const WsPageDeleted = z
  .object({ ...ENVELOPE, event: z.literal("page.deleted"), ...F["page.deleted"] })
  .meta({ id: "WsPageDeleted", description: "A trashed page subtree was deleted forever", examples: [example("page.deleted")] });

export const PageEvent = z
  .discriminatedUnion("event", [WsPageCreated, WsPageUpdated, WsPageMoved, WsPageLeft, WsPageTrashed, WsPageRestored, WsPageDeleted])
  .meta({ id: "WsPageEvent", description: "Every page event as delivered on /ws, discriminated by `event`", examples: [example("page.created")] });
export type PageEvent = z.infer<typeof PageEvent>;

export const WsServerMessage = z
  .union([PageEvent, DbEvent, CommentEvent, WsNotice, WsCaughtUp, WsReset, WsUpgradeRequired, WsPong, WsError])
  .meta({ id: "WsServerMessage", description: "Messages the server sends on /ws", examples: [{ type: "pong" }] });
export type WsServerMessage = z.infer<typeof WsServerMessage>;

export type ServerMessageRead =
  | WsServerMessage
  | { type: "unknown_event"; seq: number; prev: number }
  | { type: "unknown" };

const KNOWN_EVENT_NAMES: ReadonlySet<string> = new Set(
  [PAGE_EVENT_FIELDS, DB_EVENT_FIELDS, COMMENT_EVENT_FIELDS].flatMap((fields) => Object.keys(fields)),
);
const UnknownEventEnvelope = z.object({ type: z.literal("event"), seq: Seq, prev: Seq, event: z.string() });

/**
 * Tolerant client reader. A well-formed event envelope with an event name this build does not know becomes
 * `unknown_event` (the reader must still advance its cursor); an unknown `type` or a malformed message
 * becomes `{ type: "unknown" }`.
 */
export function parseServerMessage(raw: unknown): ServerMessageRead {
  const parsed = WsServerMessage.safeParse(raw);
  if (parsed.success) return parsed.data;
  const envelope = UnknownEventEnvelope.safeParse(raw);
  if (envelope.success && !KNOWN_EVENT_NAMES.has(envelope.data.event)) {
    return { type: "unknown_event", seq: envelope.data.seq, prev: envelope.data.prev };
  }
  return { type: "unknown" };
}

/** JSON Schema of the whole protocol (client and server messages), for docs and external clients. */
export function eventsV1JsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(z.union([WsClientMessage, WsServerMessage]), { unrepresentable: "any" });
}
