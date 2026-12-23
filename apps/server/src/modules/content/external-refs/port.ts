import type { WorkspaceId } from "@tn/core/contracts";
import type { Db } from "../../../db/client.ts";
import { scoped, scopedRead } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { findRef, findRefs, upsertRef, type ExternalRef, type RefTarget } from "./repo.ts";

export type { ExternalRef, RefTarget };

export interface ExternalRefsPort {
  find(workspaceId: WorkspaceId, targetType: RefTarget, externalId: string): Promise<ExternalRef | null>;
  /** externalId -> ref */
  findAll(workspaceId: WorkspaceId, targetType: RefTarget): Promise<Map<string, ExternalRef>>;
  upsert(workspaceId: WorkspaceId, ref: Omit<ExternalRef, "workspaceId">, now: Date): Promise<void>;
}

export const createExternalRefsPort: (db: Db) => ExternalRefsPort = (db) => ({
  find: (workspaceId, targetType, externalId) => findRef(scopedRead(db.orm, workspaceId), targetType, externalId),
  findAll: (workspaceId, targetType) => findRefs(scopedRead(db.orm, workspaceId), targetType),
  upsert: (workspaceId, ref, now) => runInTx(db.pool, (tx) => upsertRef(scoped(tx, workspaceId), ref, now)),
});
