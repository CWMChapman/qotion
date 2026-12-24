import { Readable } from "node:stream";
import { CollectionId, RowId, type PageId, type TeamId, type UserId } from "@tn/core/contracts";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { subjectOf, type ServiceCtx } from "../../../db/ctx.ts";
import { scopedRead } from "../../../db/scoped.ts";
import { AppError } from "../../../errors.ts";
import type { FilesService } from "../../files/index.ts";
import { op, type Op, type WorkspaceAccess } from "../../workspaces/index.ts";
import { userOnly, type OpSupport } from "../pages/op-support.ts";
import { getPage, listTeamRefs } from "../pages/repo.ts";
import { createAttachments } from "./attachments.ts";
import { databaseCsv, loadDatabase, rowFileIds, rowIntro, type DatabaseDeps, type ExportDatabase } from "./database.ts";
import { createNamer, safeName } from "./paths.ts";
import { childIndex, planExport, type ExportNode, type PlanRoots } from "./plan.ts";
import { renderPage, type RenderContext } from "./render.ts";
import { listExportPages, type ExportPage } from "./repo.ts";
import { ZIP_MAX_BYTES, ZIP_MAX_ENTRIES, zipStream, type ZipEntry } from "./zip-stream.ts";

export type ExportServiceDeps = DatabaseDeps & {
  db: { orm: NodePgDatabase };
  access: Pick<WorkspaceAccess, "accessFacts" | "memberTeamIds">;
  pageFacts: OpSupport["pageFacts"];
  files: Pick<FilesService, "getMeta" | "readBytes">;
  memberNames: (ctx: ServiceCtx) => Promise<readonly { userId: UserId; name: string }[]>;
  /** Stores live (not yet saved) edits first, so an export has what is on screen. */
  flushDocs: (pageIds: readonly PageId[]) => Promise<void>;
};

/** `name` is the archive's name, without `.zip`. A failure part-way breaks `stream`: a cut-off ZIP never looks whole. */
export type ExportArchive = { name: string; stream: Readable };

/** A page and a database's CSV are two entries at most, so the attachments always have room for some. */
export const EXPORT_PAGES_MAX = 30_000;
const NOTES = "Export notes.txt";

const text = (name: string, body: string): ZipEntry => ({ name, data: Buffer.from(body, "utf8") });

function assertSize(pages: readonly ExportPage[]): void {
  if (pages.length > EXPORT_PAGES_MAX) throw new AppError("PAYLOAD_TOO_LARGE", `An export holds at most ${EXPORT_PAGES_MAX} pages; export a part of the workspace instead`);
}

/** The entries of one database: its page, its CSV and a page per row. */
async function* databaseEntries(deps: ExportServiceDeps, ctx: ServiceCtx, o: RenderContext & { node: ExportNode; notes: string[] }): AsyncGenerator<ZipEntry> {
  const { node } = o;
  const database = await loadDatabase(deps, ctx, { id: CollectionId.parse(node.id) });
  if (database.truncated) o.notes.push(`"${node.path}" has more rows than the server lists. Only the first ${database.rows.length} are included.`);
  await o.attachments.add(rowFileIds(database));
  yield text(`${node.path}.md`, await renderPage(o, node, database.description === "" ? [] : [database.description]));
  yield text(`${node.path}.csv`, databaseCsv(o, node, database));
  yield* rowEntries(o, database);
}

async function* rowEntries(o: RenderContext, database: ExportDatabase): AsyncGenerator<ZipEntry> {
  for (const row of database.rows) {
    const node = o.plan.byId.get(row.id);
    // A row made after the export was planned is in the CSV only.
    if (node !== undefined) yield text(`${node.path}.md`, await renderPage(o, node, rowIntro(o, node, { database, row })));
  }
}

async function* pageEntries(deps: ExportServiceDeps, ctx: ServiceCtx, o: RenderContext & { notes: string[] }): AsyncGenerator<ZipEntry> {
  for (const node of o.plan.nodes) {
    if (node.isDatabase) yield* databaseEntries(deps, ctx, { ...o, node });
    else if (node.collectionId === null) yield text(`${node.path}.md`, await renderPage(o, node, []));
    // Rows are written with their database, except the one row that was exported on its own.
    else if (!o.plan.byId.has(node.collectionId)) {
      const database = await loadDatabase(deps, ctx, { id: node.collectionId, only: RowId.parse(node.id) });
      await o.attachments.add(rowFileIds(database));
      yield* rowEntries(o, database);
    }
  }
}

async function* fileEntries(deps: ExportServiceDeps, ctx: ServiceCtx, o: RenderContext & { notes: string[]; room: { entries: number; bytes: number } }): AsyncGenerator<ZipEntry> {
  let skipped = 0;
  for (const file of o.attachments.all()) {
    if (o.room.entries <= 0 || file.size > o.room.bytes) {
      skipped += 1;
      continue;
    }
    o.room.entries -= 1;
    o.room.bytes -= file.size;
    yield { name: file.path, data: await deps.files.readBytes(ctx, { fileId: file.fileId }), store: true };
  }
  if (skipped > 0) o.notes.push(`${skipped} attachments did not fit in one ZIP file and were left out.`);
}

async function* archiveEntries(deps: ExportServiceDeps, ctx: ServiceCtx, base: RenderContext): AsyncGenerator<ZipEntry> {
  const o = { ...base, notes: new Array<string>() };
  const room = { entries: ZIP_MAX_ENTRIES - 1, bytes: ZIP_MAX_BYTES };
  for await (const entry of pageEntries(deps, ctx, o)) {
    room.entries -= 1;
    room.bytes -= entry.data.length;
    yield entry;
  }
  yield* fileEntries(deps, ctx, { ...o, room });
  const missing = o.attachments.missing();
  if (missing > 0) o.notes.push(`${missing} attachments could not be read (deleted, or on a page you cannot open).`);
  if (o.notes.length > 0) yield text(NOTES, `${o.notes.join("\n")}\n`);
}

/** Exports pages as a ZIP of Markdown, a CSV per database and the attachments. Comments and history are not in it. */
export function createExportService(deps: ExportServiceDeps) {
  async function build(ctx: ServiceCtx, name: string, planned: ReturnType<typeof planExport>): Promise<ExportArchive> {
    await deps.flushDocs(planned.nodes.map((node) => node.id));
    const people = new Map((await deps.memberNames(ctx)).map((member) => [member.userId, member.name]));
    const read = scopedRead(deps.db.orm, ctx.workspaceId);
    const base: RenderContext = { read, plan: planned, attachments: createAttachments(deps.files, ctx), people };
    return { name: safeName(name), stream: Readable.from(zipStream(archiveEntries(deps, ctx, base), ctx.now), { objectMode: false }) };
  }

  const pagesOf = async (ctx: ServiceCtx, teamId: TeamId): Promise<ExportPage[]> => {
    const pages = await listExportPages(scopedRead(deps.db.orm, ctx.workspaceId), [teamId], EXPORT_PAGES_MAX + 1);
    assertSize(pages);
    return pages;
  };

  /** One page with everything under it: subpages, databases and their rows. */
  const page: Op<{ pageId: PageId }, ExportArchive> = op("page.read", (ctx, input) => deps.pageFacts(ctx, input.pageId), userOnly(async (ctx, input) => {
    const row = await getPage(scopedRead(deps.db.orm, ctx.workspaceId), input.pageId);
    if (row === null) throw new AppError("NOT_FOUND");
    if (row.trashedAt !== null) throw new AppError("PAGE_TRASHED");
    const pages = await pagesOf(ctx, row.teamId);
    const root = pages.find((candidate) => candidate.id === row.id);
    if (root === undefined) throw new AppError("NOT_FOUND");
    const planned = planExport([{ folder: "", pages: [root] }], childIndex(pages));
    return build(ctx, root.title, planned);
  }));

  /** Everything in the teamspaces the person belongs to, their private one included, a folder for each. */
  const workspace: Op<undefined, ExportArchive> = op("workspace.read", (ctx) => deps.access.accessFacts(subjectOf(ctx)), userOnly(async (ctx) => {
    const read = scopedRead(deps.db.orm, ctx.workspaceId);
    const teams = await listTeamRefs(read, await deps.access.memberTeamIds(subjectOf(ctx)));
    const nameIn = createNamer();
    const all: ExportPage[] = [];
    const roots: PlanRoots = [];
    for (const team of teams) {
      const pages = await pagesOf(ctx, team.id);
      all.push(...pages);
      assertSize(all);
      const top = pages.filter((candidate) => candidate.parentPageId === null && candidate.collectionId === null);
      roots.push({ folder: `${nameIn("", team.kind === "personal" ? "Private" : team.name)}/`, pages: top });
    }
    return build(ctx, `Qotion export ${ctx.now.toISOString().slice(0, 10)}`, planExport(roots, childIndex(all)));
  }));

  return { page, workspace };
}

export type ExportService = ReturnType<typeof createExportService>;
