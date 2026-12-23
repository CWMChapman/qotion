import { readFile } from "node:fs/promises";
import { z } from "zod";
import { NotionExport, NotionView, parseNotionExport, type ImportBlock, type NotionTemplate } from "@tn/core/contracts";
import { AppError } from "../../../../errors.ts";
import { loadPageBlocks } from "./blocks.ts";
import { createNotionClient, type NotionClient, type NotionClientDeps } from "./client.ts";
import { mapNotionProperties } from "./properties.ts";
import { mapCover, extractPlainText, mapNotionRow, normalizeNotionId } from "./rows.ts";
import { mapNotionView, propertyRefs, type PropertyRefs } from "./views.ts";

export interface NotionApiSourceDeps extends NotionClientDeps {
  warn?: (message: string) => void;
}

export interface NotionApiSource {
  load(databaseId: string): Promise<NotionExport>;
}

// The Qotion collection description cap (contracts/api/v1/collections.ts).
const MAX_DESCRIPTION = 2_000;

/** Hand-checked view definitions, used when the Views API refuses (an older integration, or no access). */
async function loadSavedViews(databaseId: string, warn?: (message: string) => void): Promise<NotionView[]> {
  const none = `No saved views for Notion database ${databaseId}; importing without views.`;
  if (!/^[0-9a-z-]+$/.test(databaseId)) {
    warn?.(none);
    return [];
  }
  let raw: string;
  try {
    raw = await readFile(new URL(`../../views/${databaseId}.json`, import.meta.url), "utf8");
  } catch (err) {
    if (!(err instanceof Error && "code" in err && err.code === "ENOENT")) throw err;
    warn?.(none);
    return [];
  }
  return z.array(NotionView).parse(JSON.parse(raw));
}

// Not 429: a rate limit that outlasted the retries must fail the import, not silently lose the views.
const REFUSED: ReadonlySet<number> = new Set([400, 401, 403, 404]);

/** The API status when the Views API refused the request; undefined for any other error. */
const refusedStatus = (err: unknown): number | undefined => {
  if (!(err instanceof AppError)) return undefined;
  const details = z.looseObject({ status: z.number() }).safeParse(err.details);
  return details.success && REFUSED.has(details.data.status) ? details.data.status : undefined;
};

interface ViewLoad {
  client: NotionClient;
  databaseId: string;
  properties: PropertyRefs;
  warn: ((message: string) => void) | undefined;
}

/** One view; null (with a warning) when its shape is unexpected, which must not fail the rows and bodies. */
async function loadView(o: ViewLoad, id: string): Promise<NotionView | null> {
  try {
    return mapNotionView(await o.client.getView(id), o.properties);
  } catch (err) {
    if (!(err instanceof z.ZodError)) throw err;
    const fields = err.issues.map((issue) => issue.path.join(".") || "(root)").join(", ");
    o.warn?.(`Skipped Notion view ${id}: unexpected definition at ${fields}.`);
    return null;
  }
}

async function loadViews(o: ViewLoad): Promise<NotionView[]> {
  try {
    const views: NotionView[] = [];
    for (const id of await o.client.listViewIds(o.databaseId)) {
      const view = await loadView(o, id);
      if (view) views.push(view);
    }
    return views;
  } catch (err) {
    const status = refusedStatus(err);
    if (status === undefined) throw err;
    o.warn?.(`The Notion Views API refused the request (status ${status}); using saved views instead.`);
    return loadSavedViews(o.databaseId, o.warn);
  }
}

function describe(raw: unknown, fallback: unknown, warn?: (message: string) => void): string {
  const text = extractPlainText(raw) || extractPlainText(fallback);
  if (text.length <= MAX_DESCRIPTION) return text;
  warn?.(`The database description was cut to ${MAX_DESCRIPTION} characters.`);
  return text.slice(0, MAX_DESCRIPTION);
}

const PageIcon = z.looseObject({ icon: z.looseObject({ type: z.literal("emoji"), emoji: z.string().min(1).max(16) }) });

interface TemplateLoad {
  client: NotionClient;
  dataSourceId: string | undefined;
  bodies: Record<string, ImportBlock[]>;
  warn: ((message: string) => void) | undefined;
}

// The export contract's cap (contracts/import/notion-export.ts).
const MAX_TEMPLATES = 200;

type TemplateRef = Awaited<ReturnType<NotionClient["listTemplates"]>>[number];

/** One template read as a page (its body goes into `bodies`). A refusal skips it with a warning. */
async function loadTemplate({ client, bodies, warn }: TemplateLoad, ref: TemplateRef): Promise<NotionTemplate | null> {
  try {
    const page = await client.getPage(ref.id);
    const id = normalizeNotionId(ref.id);
    const icon = PageIcon.safeParse(page).data?.icon.emoji;
    const { props } = mapNotionRow(page);
    const blocks = await loadPageBlocks(client, ref.id);
    if (blocks.length > 0) bodies[id] = blocks;
    return { id, name: ref.name, isDefault: ref.is_default === true, props, ...(icon === undefined ? {} : { icon }) };
  } catch (err) {
    const status = refusedStatus(err);
    if (status === undefined) throw err;
    warn?.(`The Notion API refused to read the database template "${ref.name}" (status ${status}); it was skipped.`);
    return null;
  }
}

async function listTemplateRefs({ client, dataSourceId, warn }: TemplateLoad): Promise<TemplateRef[]> {
  if (dataSourceId === undefined) return [];
  try {
    return await client.listTemplates(dataSourceId);
  } catch (err) {
    const status = refusedStatus(err);
    if (status === undefined) throw err;
    warn?.(`The Notion API refused to list database templates (status ${status}); none were imported.`);
    return [];
  }
}

/** The database's templates, in Notion's order. */
async function loadTemplates(o: TemplateLoad): Promise<NotionTemplate[]> {
  const refs = await listTemplateRefs(o);
  if (refs.length > MAX_TEMPLATES) o.warn?.(`Only the first ${MAX_TEMPLATES} of ${refs.length} database templates were imported.`);
  const out: NotionTemplate[] = [];
  for (const ref of refs.slice(0, MAX_TEMPLATES)) {
    const template = await loadTemplate(o, ref);
    if (template !== null) out.push(template);
  }
  return out;
}

const optionalTemplates = (templates: NotionTemplate[]) => (templates.length === 0 ? {} : { templates });

async function loadRowBodies(client: NotionClient, rowIds: readonly string[]): Promise<Record<string, ImportBlock[]>> {
  const bodies: Record<string, ImportBlock[]> = {};
  for (const id of rowIds) {
    const blocks = await loadPageBlocks(client, id);
    if (blocks.length > 0) bodies[id] = blocks;
  }
  return bodies;
}

/** Creates a Notion API importer source backed by the injected `Fetch` port. */
export function createNotionApiSource(deps: NotionApiSourceDeps): NotionApiSource {
  const client = createNotionClient(deps);

  return {
    async load(databaseId: string): Promise<NotionExport> {
      const db = await client.getDatabase(databaseId);
      const dbId = normalizeNotionId(db.id);
      const dataSourceId = db.data_sources?.[0]?.id;
      const dataSource = dataSourceId ? await client.getDataSource(dataSourceId) : undefined;
      const rawProps = dataSource ? dataSource.properties : db.properties;

      const properties = mapNotionProperties(rawProps);
      const pages = await client.queryDataSource(dataSourceId ?? db.id);
      const rows = pages.map(mapNotionRow);

      const bodies = await loadRowBodies(client, rows.map((row) => row.id));
      const templates = await loadTemplates({ client, dataSourceId, bodies, warn: deps.warn });

      const views = await loadViews({ client, databaseId: dbId, properties: propertyRefs(rawProps), warn: deps.warn });
      const description = describe(dataSource?.description, db.description, deps.warn);

      const icon = PageIcon.safeParse(db).data?.icon.emoji;
      const cover = mapCover(db.cover);

      return parseNotionExport({
        v: 1,
        source: "api",
        database: {
          id: dbId,
          title: extractPlainText(db.title),
          ...(description ? { description } : {}),
          ...(icon === undefined ? {} : { icon }),
          ...(cover === undefined ? {} : { cover }),
        },
        properties,
        views,
        rows,
        bodies,
        ...optionalTemplates(templates),
      });
    },
  };
}
