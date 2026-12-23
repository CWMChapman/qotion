// Saves a database description and applies the returned collection to the store.
// Stopgap until the store owns this write (databaseActions.setDescription, with optimistic apply and rollback).
import type { CollectionId } from "@tn/core/contracts";
import { api } from "../../common/api/index.ts";
import { randomUuid } from "../../common/id/randomUuid.ts";
import { toastStore } from "../../common/ui/index.ts";
import { databaseApi } from "./api.ts";
import { databaseActions, databaseStore } from "./store.ts";

export async function saveDescription(collectionId: CollectionId, description: string): Promise<boolean> {
  const scope = databaseStore.getState().scope;
  const account = scope === null ? null : api().accounts.indexFor(scope.userId);
  if (scope === null || account === null) return false;
  const call = { account, userId: scope.userId, workspaceId: scope.workspaceId, clientMutationId: randomUuid() };
  try {
    const saved = await databaseApi.patchCollection(call, collectionId, description);
    // The store has no direct "apply collection" action; the pure reducer takes it as a collection.updated event.
    databaseActions.applyEvent({
      type: "event",
      event: "collection.updated",
      seq: 0,
      prev: 0,
      at: saved.updatedAt,
      workspaceId: saved.workspaceId,
      teamId: saved.teamId,
      actor: { kind: "user", id: scope.userId },
      collectionId,
      version: saved.version,
      description: saved.description,
    });
    return true;
  } catch {
    toastStore.show({ message: "Couldn't save the description" });
    return false;
  }
}
