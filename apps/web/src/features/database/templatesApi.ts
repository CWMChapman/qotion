// HTTP edge of database templates (22.7). Spread into `DatabaseApi` by api.ts.
import {
  type CollectionId,
  DeleteTemplateResponse,
  ListTemplatesResponse,
  type PageId,
  type SetDefaultTemplateBody,
  TemplateSummary,
} from "@tn/core/contracts";
import { type MutationOp, requireOnline } from "../../common/api/index.ts";
import type { ApiHandle, ApiScope, WriteCall } from "./apiTypes.ts";

export const TEMPLATE_MUTATION_KINDS = [
  "database.createTemplate",
  "database.duplicateTemplate",
  "database.deleteTemplate",
  "database.setDefaultTemplate",
  "database.moveTemplate",
] as const;
export type TemplateMutationKind = (typeof TEMPLATE_MUTATION_KINDS)[number];

export interface TemplatesApi {
  list(scope: ApiScope, id: CollectionId): Promise<ListTemplatesResponse>;
  create(w: WriteCall, id: CollectionId): Promise<TemplateSummary>;
  duplicate(w: WriteCall, id: CollectionId, templateId: PageId): Promise<TemplateSummary>;
  remove(w: WriteCall, id: CollectionId, templateId: PageId): Promise<DeleteTemplateResponse>;
  setDefault(w: WriteCall, id: CollectionId, body: SetDefaultTemplateBody): Promise<ListTemplatesResponse>;
  move(w: WriteCall, id: CollectionId, to: { templateId: PageId; afterTemplateId: PageId | null }): Promise<ListTemplatesResponse>;
}

const path = (workspaceId: string, id: CollectionId): string => `/api/v1/workspaces/${workspaceId}/collections/${id}/templates`;

export function createTemplatesApi(handle: () => ApiHandle): TemplatesApi {
  const send = <T>(w: WriteCall, spec: Pick<MutationOp, "kind" | "method" | "path" | "body">, schema: { parse(data: unknown): T }): Promise<T> => {
    const { account, userId, workspaceId, clientMutationId } = w;
    return requireOnline(handle().gateway.mutate({ ...spec, account, userId, workspaceId, clientMutationId }, schema));
  };
  return {
    list: (scope, id) => handle().client.get(path(scope.workspaceId, id), ListTemplatesResponse, { account: scope.account, userId: scope.userId }),
    create: (w, id) => send(w, { kind: "database.createTemplate", method: "POST", path: path(w.workspaceId, id), body: {} }, TemplateSummary),
    duplicate: (w, id, templateId) =>
      send(w, { kind: "database.duplicateTemplate", method: "POST", path: `${path(w.workspaceId, id)}/${templateId}/duplicate`, body: {} }, TemplateSummary),
    remove: (w, id, templateId) => send(w, { kind: "database.deleteTemplate", method: "DELETE", path: `${path(w.workspaceId, id)}/${templateId}`, body: {} }, DeleteTemplateResponse),
    move: (w, id, { templateId, afterTemplateId }) =>
      send(w, { kind: "database.moveTemplate", method: "PUT", path: `${path(w.workspaceId, id)}/${templateId}/position`, body: { afterTemplateId } }, ListTemplatesResponse),
    setDefault: (w, id, body) => send(w, { kind: "database.setDefaultTemplate", method: "PUT", path: `${path(w.workspaceId, id)}/default`, body }, ListTemplatesResponse),
  };
}
