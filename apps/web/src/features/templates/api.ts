import {
  ListPageTemplatesResponse,
  PageDetail,
  PageResponse,
  RestorePageResponse,
  TrashPageResponse,
  type ApplyPageTemplateBody,
  type PageId,
  type PageTemplateId,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { api, requireOnline, type MutationOp } from "../../common/api/index.ts";
import { randomUuid } from "../../common/id/randomUuid.ts";

export interface TemplatesContext {
  account: number;
  userId: UserId;
  workspaceId: WorkspaceId;
}

export interface ApplyRequest {
  templateId: PageTemplateId;
  body: ApplyPageTemplateBody;
  clientMutationId: string;
}

/** The REST calls of the gallery; tests inject a fake. */
export interface TemplatesApi {
  list(ctx: TemplatesContext, zone: string): Promise<ListPageTemplatesResponse>;
  apply(ctx: TemplatesContext, request: ApplyRequest): Promise<PageResponse>;
  /** The server's word that nobody has given the page a title, icon, cover or subpage. */
  isEmpty(ctx: TemplatesContext, pageId: PageId): Promise<boolean>;
  trash(ctx: TemplatesContext, pageId: PageId): Promise<unknown>;
  restore(ctx: TemplatesContext, pageId: PageId): Promise<unknown>;
}

const base = ({ workspaceId }: TemplatesContext): string => `/api/v1/workspaces/${workspaceId}`;

const post = (ctx: TemplatesContext, op: Pick<MutationOp, "kind" | "path" | "body" | "clientMutationId">): MutationOp => ({
  ...op,
  method: "POST",
  account: ctx.account,
  userId: ctx.userId,
  workspaceId: ctx.workspaceId,
});

export const templatesApi: TemplatesApi = {
  list: (ctx, zone) =>
    api().client.get(`${base(ctx)}/page-templates?${new URLSearchParams({ zone })}`, ListPageTemplatesResponse, { account: ctx.account }),

  apply: (ctx, { templateId, body, clientMutationId }) =>
    requireOnline(
      api().gateway.mutate(post(ctx, { kind: "page.create", path: `${base(ctx)}/page-templates/${templateId}/pages`, body, clientMutationId }), PageResponse),
    ),

  isEmpty: async (ctx, pageId) => {
    const { page, hasChildren } = await api().client.get(`${base(ctx)}/pages/${pageId}`, PageDetail, { account: ctx.account, fresh: true });
    return hasChildren === false && page.title === "" && page.icon === null && page.cover == null && page.trashedAt === null;
  },

  trash: (ctx, pageId) =>
    requireOnline(
      api().gateway.mutate(post(ctx, { kind: "page.trash", path: `${base(ctx)}/pages/${pageId}/trash`, body: {}, clientMutationId: randomUuid() }), TrashPageResponse),
    ),

  restore: (ctx, pageId) =>
    requireOnline(
      api().gateway.mutate(post(ctx, { kind: "page.restore", path: `${base(ctx)}/pages/${pageId}/restore`, body: {}, clientMutationId: randomUuid() }), RestorePageResponse),
    ),
};
