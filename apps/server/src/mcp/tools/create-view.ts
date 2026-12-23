import { CreateViewInput, CreateViewOutput, type PropertyDef, ViewConfig, ViewId } from "@tn/core/contracts";
import type { z } from "zod";
import { AppError } from "../../errors.ts";
import { type EmailIds, filterEmails, resolveFilter, resolveSorts } from "../refs.ts";
import { pageUrl } from "../render.ts";
import { defineToolDef, type ToolEnv } from "../tool.ts";
import { resolveEmails } from "./person-emails.ts";
import { resolveViewSettings } from "./view-settings.ts";

type Input = z.infer<typeof CreateViewInput>;
type Output = z.infer<typeof CreateViewOutput>;

const PLACEHOLDER_VIEW_ID = "00000000-0000-7000-8000-000000000000";

/** Unset settings default to: every property visible in schema order, no widths, no quick filters. */
function buildViewConfig(defs: readonly PropertyDef[], input: Input, { emails, newId }: { emails: EmailIds; newId: () => string }): ViewConfig {
  const filter = input.filter === undefined ? undefined : resolveFilter(defs, input.filter, emails);
  const sorts = input.sorts === undefined ? [] : resolveSorts(defs, input.sorts);
  return ViewConfig.parse({
    v: 1,
    id: ViewId.parse(PLACEHOLDER_VIEW_ID),
    name: input.name,
    type: input.type,
    visible: defs.map((p) => p.id),
    widths: {},
    sorts,
    quickFilters: [],
    ...(filter !== undefined ? { filter } : {}),
    ...resolveViewSettings(defs, input, { newId }),
  });
}

async function executeCreateView(env: ToolEnv, input: Input): Promise<Output> {
  const { ctx, located } = await env.resolve(input.database_id);
  if (located.kind !== "database") throw new AppError("NOT_FOUND");
  const col = await env.services.collection(ctx, located.collectionId);
  const emails = await resolveEmails(env, ctx, input.filter === undefined ? [] : filterEmails(input.filter));
  const config = buildViewConfig(
    col.properties.map((p) => p.def),
    input,
    { emails, newId: env.newId },
  );
  const [created, ws] = await Promise.all([
    env.services.createView(ctx, { collectionId: located.collectionId, name: input.name, type: input.type, config }),
    env.services.workspace(ctx),
  ]);
  return {
    id: created.id,
    url: `${pageUrl(env.appUrl, ws.slug, located.pageId)}?v=${created.id}`,
  };
}

export const createView = defineToolDef({
  name: "create_view",
  input: CreateViewInput,
  output: CreateViewOutput,
  write: true,
  run: (env, input) => executeCreateView(env, input),
});
