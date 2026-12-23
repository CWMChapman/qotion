import {
  CreatePagesInput,
  CreatePagesOutput,
  type PageId,
  type PageRef,
  type PropertyDef,
  type PropertyValue,
  TeamId,
  WorkspaceId,
} from "@tn/core/contracts";
import type { ServiceCtx } from "../../db/ctx.ts";
import { AppError } from "../../errors.ts";
import type { Parent } from "../ports.ts";
import { imageBudget, writeAgentMarkdown } from "../agent-images.ts";
import { deriveMutationId } from "../mutation-id.ts";
import { type EmailIds, personEmails, toStoredProps } from "../refs.ts";
import { pageUrl } from "../render.ts";
import { defineToolDef, type ToolEnv } from "../tool.ts";
import { toPageLook } from "./page-look.ts";
import { resolveEmails } from "./person-emails.ts";
import { resolveReadable } from "./readable.ts";

type ResolvedParent = {
  ctx: ServiceCtx;
  parent: Parent;
  propDefs: readonly PropertyDef[] | null;
};

function assertSameWorkspace(ctx: ServiceCtx, workspaceId: string | undefined): void {
  if (workspaceId !== undefined && workspaceId !== ctx.workspaceId) {
    throw new AppError("FORBIDDEN");
  }
}

async function resolveDatabaseParent(env: ToolEnv, databaseId: string, workspaceId: string | undefined): Promise<ResolvedParent> {
  const { ctx, located } = await resolveReadable(env, databaseId);
  assertSameWorkspace(ctx, workspaceId);
  if (located.kind !== "database") throw new AppError("NOT_FOUND");
  const col = await env.services.collection(ctx, located.collectionId);
  return {
    ctx,
    parent: { type: "collection", collectionId: located.collectionId },
    propDefs: col.properties.map((p) => p.def),
  };
}

async function resolvePageParent(env: ToolEnv, pageId: string, workspaceId: string | undefined): Promise<ResolvedParent> {
  const { ctx, located } = await resolveReadable(env, pageId);
  assertSameWorkspace(ctx, workspaceId);
  if (located.kind === "view") throw new AppError("NOT_FOUND");
  return { ctx, parent: { type: "page", pageId: located.pageId }, propDefs: null };
}

async function resolveTeamParent(env: ToolEnv, rawTeamId: string, workspaceId: string | undefined): Promise<ResolvedParent> {
  const wsId = workspaceId === undefined ? undefined : WorkspaceId.parse(workspaceId);
  const ctx = await env.ctxFor(wsId);
  const ws = await env.services.workspace(ctx);
  const teamId = TeamId.parse(rawTeamId);
  if (!ws.teams.some((t) => t.id === teamId)) throw new AppError("NOT_FOUND");
  return { ctx, parent: { type: "team", teamId }, propDefs: null };
}

async function resolvePrivateParent(env: ToolEnv, workspaceId: string | undefined): Promise<ResolvedParent> {
  const ctx = await env.ctxFor(workspaceId === undefined ? undefined : WorkspaceId.parse(workspaceId));
  const teamId = await env.services.personalTeamId(ctx);
  return { ctx, parent: { type: "team", teamId }, propDefs: null };
}

function resolveParent(env: ToolEnv, input: CreatePagesInput): Promise<ResolvedParent> {
  if ("database_id" in input.parent) {
    return resolveDatabaseParent(env, input.parent.database_id, input.workspace_id);
  }
  if ("page_id" in input.parent) {
    return resolvePageParent(env, input.parent.page_id, input.workspace_id);
  }
  if ("private" in input.parent) return resolvePrivateParent(env, input.workspace_id);
  return resolveTeamParent(env, input.parent.team_id, input.workspace_id);
}

function buildPageProps(
  propDefs: readonly PropertyDef[] | null,
  { raw, emails }: { raw: CreatePagesInput["pages"][number]["properties"]; emails: EmailIds },
): Record<string, PropertyValue> | undefined {
  if (raw === undefined) return undefined;
  if (propDefs === null) {
    if (Object.keys(raw).length > 0) {
      throw new AppError("VALIDATION_FAILED", "Pages outside a database cannot have properties");
    }
    return undefined;
  }
  return toStoredProps(propDefs, raw, emails);
}

type CreateBatchInput = {
  env: ToolEnv;
  resolved: ResolvedParent;
  slug: string;
  items: CreatePagesInput["pages"];
  /** Collects what could not be imported (images kept as links, covers not set), each prefixed by its page's title. */
  warnings: string[];
};

/** A key identifies one page of the batch: reusing it twice would make the two pages replay into one. */
function assertUniqueKeys(items: CreatePagesInput["pages"]): void {
  const seen = new Set<string>();
  for (const item of items) {
    const key = item.idempotency_key;
    if (key === undefined) continue;
    if (seen.has(key)) throw new AppError("VALIDATION_FAILED", `idempotency_key "${key}" is used twice in this call`);
    seen.add(key);
  }
}

function mutationIds(env: ToolEnv, key: string | undefined): { create: string; look: string } | undefined {
  if (key === undefined) return undefined;
  const base = { userId: env.principal.userId, clientId: env.principal.clientId, key };
  return { create: deriveMutationId({ ...base, step: "create" }), look: deriveMutationId({ ...base, step: "look" }) };
}

function contentMutationId(env: ToolEnv, key: string | undefined): string | undefined {
  if (key === undefined) return undefined;
  return deriveMutationId({ userId: env.principal.userId, clientId: env.principal.clientId, key, step: "content" });
}

async function createBatch({ env, resolved, slug, items, warnings }: CreateBatchInput): Promise<PageRef[]> {
  assertUniqueKeys(items);
  const created: PageRef[] = [];
  const budget = imageBudget();
  const createdIds: PageId[] = [];
  try {
    for (const item of items) {
      const defs = resolved.propDefs;
      const named = defs === null || item.properties === undefined ? [] : personEmails(defs, item.properties);
      const emails = await resolveEmails(env, resolved.ctx, named);
      const properties = buildPageProps(defs, { raw: item.properties, emails });
      const ids = mutationIds(env, item.idempotency_key);
      const { id, warnings: lookWarnings = [] } = await env.services.createPage(resolved.ctx, {
        parent: resolved.parent,
        title: item.title,
        // Appended in turn, so the batch keeps its order after what the parent already has.
        append: true,
        ...(properties === undefined ? {} : { properties }),
        look: toPageLook(item),
        ...(ids === undefined ? {} : { ids }),
      });
      createdIds.push(id);
      created.push({ id, url: pageUrl(env.appUrl, slug, id) });
      warnings.push(...lookWarnings.map((warning) => `${item.title}: ${warning}`));
      if (item.content !== undefined) {
        const found = await writeAgentMarkdown(env, resolved.ctx, {
          pageId: id,
          markdown: item.content,
          mode: "replace",
          budget,
          mutationId: contentMutationId(env, item.idempotency_key),
        });
        warnings.push(...found.map((warning) => `${item.title}: ${warning}`));
      }
    }
  } catch (err) {
    if (err instanceof AppError) {
      throw new AppError(err.code, err.message, { created: createdIds });
    }
    throw err;
  }
  return created;
}

async function runCreatePages(env: ToolEnv, input: CreatePagesInput): Promise<CreatePagesOutput> {
  const resolved = await resolveParent(env, input);
  const ws = await env.services.workspace(resolved.ctx);
  const warnings: string[] = [];
  const pages = await createBatch({ env, resolved, slug: ws.slug, items: input.pages, warnings });
  return warnings.length === 0 ? { pages } : { pages, warnings };
}

export const createPagesTool = defineToolDef({
  name: "create_pages",
  input: CreatePagesInput,
  output: CreatePagesOutput,
  write: true,
  run: (env, input) => runCreatePages(env, input),
});
