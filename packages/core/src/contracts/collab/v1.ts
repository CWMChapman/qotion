import { z } from "zod";
import { UserId } from "../ids.ts";

const EXAMPLE_USER_ID = "01950000-0000-7000-8000-000000000001";

export const CollabConnectQuery = z
  .object({
    account: z.coerce.number().int().min(0).max(4),
    user: UserId,
    editorSchemaVersion: z.coerce.number().int().min(0),
  })
  .meta({
    id: "CollabConnectQuery",
    description: "Query of the /collab WebSocket upgrade; invalid values are rejected with 400 before upgrade",
    examples: [{ account: 0, user: EXAMPLE_USER_ID, editorSchemaVersion: 1 }],
  });
export type CollabConnectQuery = z.infer<typeof CollabConnectQuery>;

export const CollabAwarenessUser = z
  .object({
    id: UserId,
    name: z.string().max(200),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  })
  .meta({
    id: "CollabAwarenessUser",
    description: "The `user` field of a collaborator's awareness state; the server overwrites name and checks id",
    examples: [{ id: EXAMPLE_USER_ID, name: "Ada Lovelace", color: "#2e7d32" }],
  });
export type CollabAwarenessUser = z.infer<typeof CollabAwarenessUser>;

export const CollabReadOnlyReason = z
  .enum(["editor-outdated", "trashed", "permission", "too-large"])
  .meta({ id: "CollabReadOnlyReason", description: "Why the server made a document connection read-only", examples: ["trashed"] });

export const CollabStatelessMessage = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("read-only"), reason: CollabReadOnlyReason }),
    z.object({ type: z.literal("writable") }),
  ])
  .meta({
    id: "CollabStatelessMessage",
    description: "Server-to-client Hocuspocus stateless message about the connection's write access",
    examples: [{ type: "read-only", reason: "trashed" }, { type: "writable" }],
  });
export type CollabStatelessMessage = z.infer<typeof CollabStatelessMessage>;

export type CollabStatelessRead = CollabStatelessMessage | { type: "unknown" };

/** Tolerant client reader: accepts the JSON string Hocuspocus delivers or a parsed object; anything else is `unknown`. */
export function parseCollabStateless(raw: unknown): CollabStatelessRead {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return { type: "unknown" };
    }
  }
  const parsed = CollabStatelessMessage.safeParse(value);
  return parsed.success ? parsed.data : { type: "unknown" };
}
