import { CreateDatabaseInput, CreateDatabaseOutput, TeamId, WorkspaceId } from "@tn/core/contracts";
import type { z } from "zod";
import type { ServiceCtx } from "../../db/ctx.ts";
import { AppError } from "../../errors.ts";
import type { Parent } from "../ports.ts";
import { pageUrl } from "../render.ts";
import { defineToolDef, type ToolEnv } from "../tool.ts";
import { toPageLook } from "./page-look.ts";
import { toPropertyConfig } from "./property-config.ts";
import { resolveReadable } from "./readable.ts";
import { toSchemaEntries } from "./schema-entries.ts";

type Input = z.infer<typeof CreateDatabaseInput>;
type ChildParent = Exclude<Parent, { type: "collection" }>;

async function resolveDatabaseParent(env: ToolEnv, input: Input): Promise<{ ctx: ServiceCtx; parent: ChildParent }> {
  if ("page_id" in input.parent) {
    const { ctx, located } = await resolveReadable(env, input.parent.page_id);
    if (input.workspace_id !== undefined && input.workspace_id !== ctx.workspaceId) {
      throw new AppError("FORBIDDEN");
    }
    if (located.kind !== "page") {
      throw new AppError("VALIDATION_FAILED", "parent.page_id must refer to a page");
    }
    return { ctx, parent: { type: "page", pageId: located.pageId } };
  }
  const workspaceId = input.workspace_id === undefined ? undefined : WorkspaceId.parse(input.workspace_id);
  const ctx = await env.ctxFor(workspaceId);
  const ws = await env.services.workspace(ctx);
  const teamId = TeamId.parse(input.parent.team_id);
  if (!ws.teams.some((t) => t.id === teamId)) {
    throw new AppError("NOT_FOUND");
  }
  return { ctx, parent: { type: "team", teamId } };
}

async function executeCreateDatabase(env: ToolEnv, input: Input): Promise<z.infer<typeof CreateDatabaseOutput>> {
  const { ctx, parent } = await resolveDatabaseParent(env, input);
  const properties = input.properties.map((spec) => ({
    name: spec.name,
    type: spec.type,
    config: toPropertyConfig(spec),
  }));
  const description = input.description === undefined ? {} : { description: input.description };
  const look = toPageLook(input);
  const created = await env.services.createDatabase(ctx, { parent, title: input.title, inline: input.inline, properties, look, ...description });
  const [col, ws] = await Promise.all([
    env.services.collection(ctx, created.collectionId),
    env.services.workspace(ctx),
  ]);
  const warnings = created.warnings ?? [];
  return {
    id: created.collectionId,
    page_id: created.pageId,
    url: pageUrl(env.appUrl, ws.slug, created.pageId),
    schema: toSchemaEntries(col.properties),
    ...(warnings.length === 0 ? {} : { warnings }),
  };
}

export const createDatabase = defineToolDef({
  name: "create_database",
  input: CreateDatabaseInput,
  output: CreateDatabaseOutput,
  write: true,
  run: (env, input) => executeCreateDatabase(env, input),
});
