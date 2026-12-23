import { z } from "zod";
import { PropertyId, TeamId } from "../ids.ts";
import { PropertyValue } from "../stored/property-value.ts";
import { COMMENT_EVENT_EXAMPLE_FIELDS, COMMENT_EVENT_FIELDS } from "./comment-events.ts";
import { EXAMPLE_FIELDS, EX } from "./examples.ts";
import { PAGE_EVENT_FIELDS } from "./page-events.ts";
import { DB_EVENT_EXAMPLE_FIELDS, DB_EVENT_FIELDS, LINKED_VIEW_EXAMPLE_FIELDS, LINKED_VIEW_MESSAGE, linkedViewHasNoView } from "./db-events.ts";

// The `activity.event` JSONB. `v` is required and kept forever: an old row is upgraded by parseStoredEvent,
// never rewritten. `page.left` is a projection of `page.moved` for recipients, so it is never stored.
const BASE = { v: z.literal(1), teamId: TeamId.nullable(), fromTeamId: TeamId.optional() };

function example<N extends keyof typeof EXAMPLE_FIELDS>(event: N) {
  return { v: 1, event, teamId: EX.teamId, ...EXAMPLE_FIELDS[event] };
}
function dbExample<N extends keyof typeof DB_EVENT_EXAMPLE_FIELDS>(event: N) {
  return { v: 1, event, teamId: EX.teamId, ...DB_EVENT_EXAMPLE_FIELDS[event] };
}
function commentExample<N extends keyof typeof COMMENT_EVENT_EXAMPLE_FIELDS>(event: N) {
  return { v: 1, event, teamId: EX.teamId, ...COMMENT_EVENT_EXAMPLE_FIELDS[event] };
}
const linkedExample = (event: "view.created" | "view.updated") => ({ v: 1, event, teamId: EX.teamId, ...LINKED_VIEW_EXAMPLE_FIELDS });

const F = PAGE_EVENT_FIELDS;
// Why `title` is optional on created: purge and delete-forever redact titles from stored rows (SKILL §5).
export const StoredPageCreated = z
  .object({ ...BASE, event: z.literal("page.created"), ...F["page.created"], title: F["page.created"].title.optional() })
  .meta({ id: "StoredPageCreated", description: "Stored page.created event (title may be redacted)", examples: [example("page.created")] });
export const StoredPageUpdated = z
  .object({ ...BASE, event: z.literal("page.updated"), ...F["page.updated"] })
  .meta({ id: "StoredPageUpdated", description: "Stored page.updated event", examples: [example("page.updated")] });
export const StoredPageMoved = z
  .object({ ...BASE, event: z.literal("page.moved"), ...F["page.moved"] })
  .meta({ id: "StoredPageMoved", description: "Stored page.moved event; teamId is the destination, fromTeamId the source", examples: [example("page.moved")] });
export const StoredPageTrashed = z
  .object({ ...BASE, event: z.literal("page.trashed"), ...F["page.trashed"] })
  .meta({ id: "StoredPageTrashed", description: "Stored page.trashed event", examples: [example("page.trashed")] });
export const StoredPageRestored = z
  .object({ ...BASE, event: z.literal("page.restored"), ...F["page.restored"] })
  .meta({ id: "StoredPageRestored", description: "Stored page.restored event", examples: [example("page.restored")] });
export const StoredPageDeleted = z
  .object({ ...BASE, event: z.literal("page.deleted"), ...F["page.deleted"] })
  .meta({ id: "StoredPageDeleted", description: "Stored page.deleted event", examples: [example("page.deleted")] });

// Database events (additive). `teamId` is `activity.team_id`: the database page's team, or the host page's
// team for a linked view. Optional full objects are only stored when small (see the constructors).
const D = DB_EVENT_FIELDS;
export const StoredRowCreated = z
  .object({ ...BASE, event: z.literal("row.created"), ...D["row.created"] })
  .meta({ id: "StoredRowCreated", description: "Stored row.created event", examples: [dbExample("row.created")] });
export const StoredRowUpdated = z
  .object({ ...BASE, event: z.literal("row.updated"), ...D["row.updated"] })
  .meta({ id: "StoredRowUpdated", description: "Stored row.updated event; `changed` is at most 64 KiB, `changedIds` is complete", examples: [dbExample("row.updated")] });
export const StoredRowMoved = z
  .object({ ...BASE, event: z.literal("row.moved"), ...D["row.moved"] })
  .meta({ id: "StoredRowMoved", description: "Stored row.moved event", examples: [dbExample("row.moved")] });
export const StoredPropertyCreated = z
  .object({ ...BASE, event: z.literal("property.created"), ...D["property.created"] })
  .meta({ id: "StoredPropertyCreated", description: "Stored property.created event", examples: [dbExample("property.created")] });
export const StoredPropertyUpdated = z
  .object({ ...BASE, event: z.literal("property.updated"), ...D["property.updated"] })
  .meta({ id: "StoredPropertyUpdated", description: "Stored property.updated event", examples: [dbExample("property.updated")] });
export const StoredPropertyDeleted = z
  .object({ ...BASE, event: z.literal("property.deleted"), ...D["property.deleted"] })
  .meta({ id: "StoredPropertyDeleted", description: "Stored property.deleted event", examples: [dbExample("property.deleted")] });
export const StoredViewCreated = z
  .object({ ...BASE, event: z.literal("view.created"), ...D["view.created"] })
  .refine(linkedViewHasNoView, { path: ["view"], message: LINKED_VIEW_MESSAGE })
  .meta({ id: "StoredViewCreated", description: "Stored view.created event; a linked view carries ids only", examples: [dbExample("view.created"), linkedExample("view.created")] });
export const StoredViewUpdated = z
  .object({ ...BASE, event: z.literal("view.updated"), ...D["view.updated"] })
  .refine(linkedViewHasNoView, { path: ["view"], message: LINKED_VIEW_MESSAGE })
  .meta({ id: "StoredViewUpdated", description: "Stored view.updated event; a linked view carries ids only", examples: [dbExample("view.updated"), linkedExample("view.updated")] });
export const StoredViewDeleted = z
  .object({ ...BASE, event: z.literal("view.deleted"), ...D["view.deleted"] })
  .meta({ id: "StoredViewDeleted", description: "Stored view.deleted event", examples: [dbExample("view.deleted")] });
export const StoredCollectionUpdated = z
  .object({ ...BASE, event: z.literal("collection.updated"), ...D["collection.updated"] })
  .meta({ id: "StoredCollectionUpdated", description: "Stored collection.updated event", examples: [dbExample("collection.updated")] });

export const StoredCollectionTemplatesChanged = z
  .object({ ...BASE, event: z.literal("collection.templates_changed"), ...D["collection.templates_changed"] })
  .meta({ id: "StoredCollectionTemplatesChanged", description: "Stored collection.templates_changed event", examples: [dbExample("collection.templates_changed")] });

// Comment events (additive). A page's team is never null, so unlike BASE the teamId is required: a comment
// event without a team could never reach a socket. Ids only, never comment text.
const CommentC = COMMENT_EVENT_FIELDS;
export const StoredCommentCreated = z
  .object({ ...BASE, teamId: TeamId, event: z.literal("comment.created"), ...CommentC["comment.created"] })
  .meta({ id: "StoredCommentCreated", description: "Stored comment.created event; ids only", examples: [commentExample("comment.created")] });
export const StoredCommentUpdated = z
  .object({ ...BASE, teamId: TeamId, event: z.literal("comment.updated"), ...CommentC["comment.updated"] })
  .meta({ id: "StoredCommentUpdated", description: "Stored comment.updated event; ids only", examples: [commentExample("comment.updated")] });
export const StoredCommentAnchorsHealed = z
  .object({ ...BASE, teamId: TeamId, event: z.literal("comment.anchors_healed"), ...CommentC["comment.anchors_healed"] })
  .meta({ id: "StoredCommentAnchorsHealed", description: "Stored comment.anchors_healed event; ids only", examples: [commentExample("comment.anchors_healed")] });

export const StoredEvent = z
  .discriminatedUnion("event", [
    StoredPageCreated,
    StoredPageUpdated,
    StoredPageMoved,
    StoredPageTrashed,
    StoredPageRestored,
    StoredPageDeleted,
    StoredRowCreated,
    StoredRowUpdated,
    StoredRowMoved,
    StoredPropertyCreated,
    StoredPropertyUpdated,
    StoredPropertyDeleted,
    StoredViewCreated,
    StoredViewUpdated,
    StoredViewDeleted,
    StoredCollectionUpdated,
    StoredCollectionTemplatesChanged,
    StoredCommentCreated,
    StoredCommentUpdated,
    StoredCommentAnchorsHealed,
  ])
  .meta({ id: "StoredEvent", description: "Stored activity event v1, discriminated by `event`", examples: [example("page.created")] });
export type StoredEvent = z.infer<typeof StoredEvent>;

/** Events whose `teamId` may be null because they concern the whole workspace (page events have none; membership events add some). */
export const WORKSPACE_WIDE_EVENTS: readonly string[] = [];

/** Upgrades a stored event to the latest version; throws on a missing `v`, an unknown version or an unknown event. */
export function parseStoredEvent(raw: unknown): StoredEvent {
  return StoredEvent.parse(raw);
}

type Fields<N extends StoredEvent["event"]> = Omit<Extract<StoredEvent, { event: N }>, "v" | "event" | "teamId">;

export const storedPageCreated = (teamId: TeamId, f: Fields<"page.created">): StoredEvent => ({ v: 1, event: "page.created", teamId, ...f });
export const storedPageUpdated = (teamId: TeamId, f: Fields<"page.updated">): StoredEvent => ({ v: 1, event: "page.updated", teamId, ...f });
export const storedPageMoved = (teamId: TeamId, f: Fields<"page.moved">): StoredEvent => ({ v: 1, event: "page.moved", teamId, ...f });
export const storedPageTrashed = (teamId: TeamId, f: Fields<"page.trashed">): StoredEvent => ({ v: 1, event: "page.trashed", teamId, ...f });
export const storedPageRestored = (teamId: TeamId, f: Fields<"page.restored">): StoredEvent => ({ v: 1, event: "page.restored", teamId, ...f });
export const storedPageDeleted = (teamId: TeamId, f: Fields<"page.deleted">): StoredEvent => ({ v: 1, event: "page.deleted", teamId, ...f });

// Database constructors. Services never hand-build `activity.event`.
export const STORED_CHANGED_MAX_BYTES = 64 * 1024;
export const STORED_OPTIONAL_OBJECT_MAX_BYTES = 4 * 1024;

const ASCII_MAX = 0x7f;
const TWO_BYTE_MAX = 0x7ff;

/** UTF-8 size of a value's JSON (core has no TextEncoder/Buffer types). */
function jsonBytes(value: unknown): number {
  const text = JSON.stringify(value);
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit <= ASCII_MAX) bytes += 1;
    else if (unit <= TWO_BYTE_MAX) bytes += 2;
    else bytes += 3; // a surrogate pair is two units of 3 = 6 here; 4 in UTF-8, so this over-counts safely
  }
  return bytes;
}

/** `value` only when its JSON is small enough to ride in the event; otherwise the client refetches. */
function smallOrUndefined<T>(value: T | undefined): T | undefined {
  return value !== undefined && jsonBytes(value) <= STORED_OPTIONAL_OBJECT_MAX_BYTES ? value : undefined;
}

const ChangedValues = z.record(PropertyId, PropertyValue);
type Changed = z.infer<typeof ChangedValues>;

/** Drops text (rich text) values, largest first, until `changed` fits `STORED_CHANGED_MAX_BYTES`. */
function trimChanged(changed: Changed): Changed {
  if (jsonBytes(changed) <= STORED_CHANGED_MAX_BYTES) return changed;
  const kept = new Map(Object.entries(changed));
  const text = [...kept]
    .filter(([, value]) => Array.isArray(value))
    .map(([key, value]) => ({ key, bytes: jsonBytes(value) }))
    .sort((a, b) => b.bytes - a.bytes);
  for (const { key } of text) {
    kept.delete(key);
    if (jsonBytes(Object.fromEntries(kept)) <= STORED_CHANGED_MAX_BYTES) break;
  }
  return ChangedValues.parse(Object.fromEntries(kept));
}

export const storedRowCreated = (teamId: TeamId, f: Fields<"row.created">): StoredEvent => {
  const { row, ...rest } = f;
  const small = smallOrUndefined(row);
  return { v: 1, event: "row.created", teamId, ...rest, ...(small === undefined ? {} : { row: small }) };
};

/** `changed` maps every patched property to its new value (null = cleared); `changedIds` is derived from its keys. */
export const storedRowUpdated = (
  teamId: TeamId,
  f: Omit<Fields<"row.updated">, "changedIds" | "changed"> & { changed: Changed },
): StoredEvent => {
  const { changed, ...rest } = f;
  const trimmed = trimChanged(changed);
  const changedIds = Object.keys(changed).map((id) => PropertyId.parse(id));
  return { v: 1, event: "row.updated", teamId, ...rest, changedIds, ...(Object.keys(trimmed).length > 0 ? { changed: trimmed } : {}) };
};

export const storedRowMoved = (teamId: TeamId, f: Fields<"row.moved">): StoredEvent => ({ v: 1, event: "row.moved", teamId, ...f });

export const storedPropertyCreated = (teamId: TeamId, f: Fields<"property.created">): StoredEvent => {
  const { property, ...rest } = f;
  const small = smallOrUndefined(property);
  return { v: 1, event: "property.created", teamId, ...rest, ...(small === undefined ? {} : { property: small }) };
};
export const storedPropertyUpdated = (teamId: TeamId, f: Fields<"property.updated">): StoredEvent => {
  const { property, ...rest } = f;
  const small = smallOrUndefined(property);
  return { v: 1, event: "property.updated", teamId, ...rest, ...(small === undefined ? {} : { property: small }) };
};
export const storedPropertyDeleted = (teamId: TeamId, f: Fields<"property.deleted">): StoredEvent => ({ v: 1, event: "property.deleted", teamId, ...f });

// A linked view (hostPageId set) never carries `view`; pass the host page's team as `teamId` for it.
function ownViewOnly<T extends { hostPageId: string | null; view?: Fields<"view.created">["view"] }>(f: T): Fields<"view.created">["view"] {
  return f.hostPageId === null ? smallOrUndefined(f.view) : undefined;
}
export const storedViewCreated = (teamId: TeamId, f: Fields<"view.created">): StoredEvent => {
  const { view, ...rest } = f;
  const kept = ownViewOnly({ hostPageId: f.hostPageId, view });
  return { v: 1, event: "view.created", teamId, ...rest, ...(kept === undefined ? {} : { view: kept }) };
};
export const storedViewUpdated = (teamId: TeamId, f: Fields<"view.updated">): StoredEvent => {
  const { view, ...rest } = f;
  const kept = ownViewOnly({ hostPageId: f.hostPageId, view });
  return { v: 1, event: "view.updated", teamId, ...rest, ...(kept === undefined ? {} : { view: kept }) };
};
export const storedViewDeleted = (teamId: TeamId, f: Fields<"view.deleted">): StoredEvent => ({ v: 1, event: "view.deleted", teamId, ...f });
export const storedCollectionUpdated = (teamId: TeamId, f: Fields<"collection.updated">): StoredEvent => {
  const { description, ...rest } = f;
  const small = smallOrUndefined(description);
  return { v: 1, event: "collection.updated", teamId, ...rest, ...(small === undefined ? {} : { description: small }) };
};

export const storedCollectionTemplatesChanged = (teamId: TeamId, f: Fields<"collection.templates_changed">): StoredEvent => ({ v: 1, event: "collection.templates_changed", teamId, ...f });

// Comment constructors: one options object that includes `teamId` (the page's team, read in the write tx).
type CommentFields<N extends "comment.created" | "comment.updated" | "comment.anchors_healed"> = Omit<Extract<StoredEvent, { event: N }>, "v" | "event" | "fromTeamId">;
export const storedCommentCreated = (f: CommentFields<"comment.created">): StoredEvent => ({ v: 1, event: "comment.created", ...f });
export const storedCommentUpdated = (f: CommentFields<"comment.updated">): StoredEvent => ({ v: 1, event: "comment.updated", ...f });
export const storedCommentAnchorsHealed = (f: CommentFields<"comment.anchors_healed">): StoredEvent => ({ v: 1, event: "comment.anchors_healed", ...f });
