import { ArchivePagesInput, ArchivePagesOutput, type PageId } from "@tn/core/contracts";
import { AppError } from "../../errors.ts";
import { defineToolDef, type ToolEnv } from "../tool.ts";
import { resolvePageIds } from "./readable.ts";

async function runArchivePages(env: ToolEnv, input: ArchivePagesInput): Promise<ArchivePagesOutput> {
  const { ctx, pageIds } = await resolvePageIds(env, input.page_ids);
  const applied: PageId[] = [];
  try {
    for (const pageId of pageIds) {
      await env.services.trashPage(ctx, pageId);
      applied.push(pageId);
    }
  } catch (err) {
    if (err instanceof AppError) {
      throw new AppError(err.code, err.message, { applied });
    }
    throw err;
  }
  return { archived: applied };
}

export const archivePagesTool = defineToolDef({
  name: "archive_pages",
  input: ArchivePagesInput,
  output: ArchivePagesOutput,
  write: true,
  run: (env, input) => runArchivePages(env, input),
});
