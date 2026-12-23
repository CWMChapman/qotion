import type { CommentId, OptionId, PageId, PropertyId, UserId, WorkspaceId } from "@tn/core/contracts";
import type { Db } from "../../../db/client.ts";
import type { BlockRef } from "../../content/index.ts";
import type { RecipientAccess } from "../access/public.ts";
import type { TeamRenderDeps } from "./team-render.ts";

// The read side of one inbox render batch. Kept apart from render.ts so that the batch-id collection (batch.ts)
// and the renderer can both use them without importing each other.

export interface PageMetaRead {
  title: string;
  collectionId: string | null;
}

export interface CommentExcerptRead {
  excerpt: string;
}

export interface PropertySchemaRead {
  id: PropertyId;
  name: string;
  type: string;
  options: { id: OptionId; name: string }[];
}

export interface InboxRenderDeps extends TeamRenderDeps {
  recipientAccess: Pick<RecipientAccess, "filterReaders">;
  getWorkspaceRow: (
    db: Pick<Db, "orm">,
    workspaceId: WorkspaceId,
  ) => Promise<{ id: WorkspaceId; slug: string; name: string } | null>;
  listMemberIds: (db: Pick<Db, "orm">, workspaceId: WorkspaceId) => Promise<UserId[]>;
  getUsersByIds: (
    db: Pick<Db, "orm">,
    ids: readonly UserId[],
  ) => Promise<{ id: UserId; name: string; email: string }[]>;
  getPagesMeta: (
    db: Pick<Db, "orm">,
    opts: { workspaceId: WorkspaceId; pageIds: readonly PageId[] },
  ) => Promise<Map<PageId, PageMetaRead>>;
  getCommentForNotification: (
    db: Pick<Db, "orm">,
    opts: { workspaceId: WorkspaceId; commentId: CommentId },
  ) => Promise<CommentExcerptRead | null>;
  getPropertySchemas: (
    db: Pick<Db, "orm">,
    opts: { workspaceId: WorkspaceId; collectionId: string },
  ) => Promise<PropertySchemaRead[]>;
  /** Block text for body mentions, keyed by `blockExcerptKey`. */
  getBlockExcerpts: (
    db: Pick<Db, "orm">,
    opts: { workspaceId: WorkspaceId; refs: readonly BlockRef[] },
  ) => Promise<Map<string, string>>;
}
