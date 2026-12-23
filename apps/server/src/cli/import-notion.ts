import { z } from "zod";
import type { ImportReport, NotionExport, TeamId, WorkspaceId } from "@tn/core/contracts";
import type { ServiceCtx } from "../db/ctx.ts";
import { AppError } from "../errors.ts";
import type { ImportService, LoadFixture, NotionCommentSource } from "../modules/importer/index.ts";

const VALUE_FLAGS = new Set(["--source", "--database", "--dir", "--workspace", "--team", "--as"]);
const BOOL_FLAGS = new Set(["--dry-run", "--refresh-bodies", "--refresh-views", "--json"]);

const ImportArgsSchema = z
  .object({
    source: z.enum(["fixture", "api"]),
    database: z.string().min(1).optional(),
    dir: z.string().min(1).optional(),
    workspace: z.string().min(1),
    team: z.string().min(1).default("General"),
    as: z.string().min(1).optional(),
    dryRun: z.boolean().default(false),
    refreshBodies: z.boolean().default(false),
    refreshViews: z.boolean().default(false),
    json: z.boolean().default(false),
  })
  .superRefine((val, ctx) => {
    if (val.source === "api" && val.database === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["database"],
        message: "--database is required when --source=api",
      });
    }
  });

export type ImportCliArgs = z.infer<typeof ImportArgsSchema>;

export interface ResolvedImportTarget {
  ctx: ServiceCtx;
  workspaceId: WorkspaceId;
  teamId: TeamId;
}

export interface ImportCliDeps {
  loadFixture: LoadFixture;
  loadApi: (input: { token: string; databaseId: string }) => Promise<NotionExport>;
  /** Reads the source's comments (API imports only). */
  commentSource?: (input: { token: string }) => NotionCommentSource;
  importer: ImportService;
  resolveTarget: (slug: string, team: string, asEmail?: string) => Promise<ResolvedImportTarget>;
  env: { nodeEnv?: string; notionToken?: string };
  out: { stdout: (line: string) => void; stderr: (line: string) => void };
}

function toCamelFlag(flag: string): string {
  return flag.slice(2).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

function tokenizeArgs(argv: readonly string[]): Record<string, string | boolean> {
  const raw: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) continue;
    const eqIdx = arg.indexOf("=");
    const flag = eqIdx === -1 ? arg : arg.slice(0, eqIdx);

    if (BOOL_FLAGS.has(flag)) {
      if (eqIdx !== -1) throw new Error(`Flag ${flag} does not take a value`);
      raw[toCamelFlag(flag)] = true;
      continue;
    }
    if (VALUE_FLAGS.has(flag)) {
      const value = eqIdx === -1 ? argv[++i] : arg.slice(eqIdx + 1);
      if (value === undefined || value.length === 0) throw new Error(`Flag ${flag} requires a value`);
      raw[toCamelFlag(flag)] = value;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  return raw;
}

/** Parses CLI arguments for the Notion importer. */
export function parseImportArgs(argv: readonly string[]): ImportCliArgs {
  return ImportArgsSchema.parse(tokenizeArgs(argv));
}

function formatCountsRow(label: string, counts: ImportReport["properties"]): string {
  return [
    label.padEnd(12),
    String(counts.created).padStart(7),
    String(counts.updated).padStart(7),
    String(counts.unchanged).padStart(9),
    String(counts.skipped).padStart(7),
  ].join(" ");
}

/** Formats an `ImportReport` as a human-readable summary table. */
export function formatReport(report: ImportReport): string {
  const lines: string[] = [
    `Import (${report.source}${report.dryRun ? ", dry-run" : ""}) — database ${report.databaseId}`,
    `Collection: ${report.collection.action} (collectionId=${report.collection.collectionId ?? "-"}, pageId=${report.collection.pageId ?? "-"})`,
    "",
    "Kind         created updated unchanged skipped",
    formatCountsRow("properties", report.properties),
    formatCountsRow("options", report.options),
    formatCountsRow("views", report.views),
    formatCountsRow("rows", report.rows),
    "",
    `Bodies: written=${report.bodies.written}, skipped=${report.bodies.skipped}`,
    `Files:  downloaded=${report.files.downloaded}, linked=${report.files.linked}, failed=${report.files.failed}`,
  ];
  if (report.unsupported.length > 0) {
    lines.push("", `Unsupported (${report.unsupported.length}):`);
    for (const item of report.unsupported) {
      lines.push(`  - [${item.kind}] ${item.name} (${item.notionType}): ${item.detail}`);
    }
  }
  if (report.warnings.length > 0) {
    lines.push("", `Warnings (${report.warnings.length}):`);
    for (const warning of report.warnings) lines.push(`  - ${warning}`);
  }
  return lines.join("\n");
}

function redactToken(text: string, token: string | undefined): string {
  if (token === undefined || token.length === 0) return text;
  return text.replaceAll(token, "[REDACTED]");
}

async function loadExport(args: ImportCliArgs, deps: ImportCliDeps): Promise<NotionExport> {
  if (args.source === "fixture") {
    if (deps.env.nodeEnv === "production") {
      throw new AppError("IMPORT_SOURCE_UNAVAILABLE", "Fixture source is unavailable in production");
    }
    return deps.loadFixture(args.dir === undefined ? undefined : { rootDir: args.dir });
  }
  const token = deps.env.notionToken;
  if (token === undefined || token.trim().length === 0) {
    throw new AppError("IMPORT_SOURCE_UNAVAILABLE", "NOTION_TOKEN is required when --source=api");
  }
  const databaseId = args.database;
  if (databaseId === undefined) {
    throw new AppError("VALIDATION_FAILED", "--database is required when --source=api");
  }
  return deps.loadApi({ token, databaseId });
}

function commentsOf(args: ImportCliArgs, deps: ImportCliDeps): { comments?: NotionCommentSource } {
  const token = deps.env.notionToken;
  if (args.source !== "api" || token === undefined || deps.commentSource === undefined) return {};
  return { comments: deps.commentSource({ token }) };
}

/** Runs the Notion import CLI and returns exit code 0 on success or 1 on error. */
export async function runImportCli(argv: readonly string[], deps: ImportCliDeps): Promise<number> {
  try {
    const args = parseImportArgs(argv);
    const source = await loadExport(args, deps);
    const target = await deps.resolveTarget(args.workspace, args.team, args.as);
    const report = await deps.importer.run(target.ctx, {
      source,
      workspaceId: target.workspaceId,
      teamId: target.teamId,
      dryRun: args.dryRun,
      refreshBodies: args.refreshBodies,
      refreshViews: args.refreshViews,
      ...commentsOf(args, deps),
    });
    const output = args.json ? JSON.stringify(report, null, 2) : formatReport(report);
    deps.out.stdout(redactToken(output, deps.env.notionToken));
    return 0;
  } catch (err) {
    const message =
      err instanceof AppError
        ? `${err.code}: ${err.message}`
        : err instanceof Error
          ? err.message
          : String(err);
    deps.out.stderr(redactToken(message, deps.env.notionToken));
    return 1;
  }
}
