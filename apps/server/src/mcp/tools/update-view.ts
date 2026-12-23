import { type PropertyDef, UpdateViewInput, UpdateViewOutput, ViewConfig } from "@tn/core/contracts";
import type { z } from "zod";
import { AppError } from "../../errors.ts";
import { type EmailIds, filterEmails, resolveFilter, resolveSorts } from "../refs.ts";
import { defineToolDef, type ToolEnv } from "../tool.ts";
import { resolveEmails } from "./person-emails.ts";
import { resolveViewSettings } from "./view-settings.ts";

type Input = z.infer<typeof UpdateViewInput>;
type Output = z.infer<typeof UpdateViewOutput>;

/** Members the agent gave replace the stored ones; the rest are kept, and null clears the filter or grouping. */
function mergeViewConfig(
  current: ViewConfig,
  defs: readonly PropertyDef[],
  { input, emails, newId }: { input: Input; emails: EmailIds; newId: () => string },
): ViewConfig {
  const cleared = { filter: input.filter === null, group: input.group_by === null };
  if (cleared.group && current.type === "board") {
    throw new AppError("VALIDATION_FAILED", "A board view needs a grouping");
  }
  const filter =
    input.filter === null
      ? undefined
      : input.filter !== undefined
        ? resolveFilter(defs, input.filter, emails)
        : current.filter;
  // `resolveViewSettings` never sees null: it only builds the members the agent gave.
  const settings = resolveViewSettings(defs, { ...input, group_by: input.group_by === null ? undefined : input.group_by }, { current, newId });
  const next: ViewConfig = { ...current };
  if (cleared.filter) delete next.filter;
  if (cleared.group) delete next.group;
  return ViewConfig.parse({
    ...next,
    name: input.name ?? current.name,
    sorts: input.sorts !== undefined ? resolveSorts(defs, input.sorts) : current.sorts,
    ...(filter !== undefined ? { filter } : {}),
    ...settings,
  });
}

async function executeUpdateView(env: ToolEnv, input: Input): Promise<Output> {
  const { ctx, located } = await env.resolve(input.view_id);
  if (located.kind !== "view") throw new AppError("NOT_FOUND");
  const col = await env.services.collection(ctx, located.collectionId);
  const current = col.views.find((v) => v.id === located.viewId);
  if (current === undefined) throw new AppError("NOT_FOUND");
  const emails = await resolveEmails(env, ctx, input.filter === undefined || input.filter === null ? [] : filterEmails(input.filter));
  const config = mergeViewConfig(
    current.config,
    col.properties.map((p) => p.def),
    { input, emails, newId: env.newId },
  );
  await env.services.updateView(
    ctx,
    located.viewId,
    { ...(input.name !== undefined ? { name: input.name } : {}), config },
    current.version,
  );
  return { id: located.viewId };
}

export const updateView = defineToolDef({
  name: "update_view",
  input: UpdateViewInput,
  output: UpdateViewOutput,
  write: true,
  run: (env, input) => executeUpdateView(env, input),
});
