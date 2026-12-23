import { z } from "zod";
import { AppError } from "../../../../errors.ts";
import { FetchError, type Fetch, type FetchResponse } from "../../../../infra/fetch/port.ts";

export interface NotionClientDeps {
  fetch: Fetch;
  token: string;
  apiBase?: string;
  notionVersion?: string;
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_API_BASE = "https://api.notion.com/v1";
const DEFAULT_VERSION = "2025-09-03";
const MAX_TRIES = 5;
const MAX_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 30_000;
const PAGE_SIZE = 100;

const decoder = new TextDecoder();

const NotionErrorBody = z.looseObject({
  code: z.string().optional(),
  message: z.string().optional(),
  request_id: z.string().optional(),
});

const NotionListResponse = z.looseObject({
  results: z.array(z.looseObject({})),
  has_more: z.boolean().optional(),
  next_cursor: z.string().nullable().optional(),
});

export const NotionDatabaseResponse = z.looseObject({
  id: z.string(),
  title: z.array(z.looseObject({})).optional(),
  description: z.array(z.looseObject({})).optional(),
  icon: z.unknown().optional(),
  cover: z.unknown().optional(),
  data_sources: z.array(z.looseObject({ id: z.string(), name: z.string().optional() })).optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
});
export type NotionDatabaseResponse = z.infer<typeof NotionDatabaseResponse>;

export const NotionDataSourceResponse = z.looseObject({
  id: z.string(),
  description: z.array(z.looseObject({})).optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
});
export type NotionDataSourceResponse = z.infer<typeof NotionDataSourceResponse>;

export const NotionViewResponse = z.looseObject({
  id: z.string(),
  name: z.string().nullable().optional(),
  type: z.string(),
  filter: z.record(z.string(), z.unknown()).nullable().optional(),
  sorts: z.array(z.record(z.string(), z.unknown())).nullable().optional(),
  quick_filters: z.record(z.string(), z.unknown()).nullable().optional(),
  configuration: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type NotionViewResponse = z.infer<typeof NotionViewResponse>;

const NotionTemplateRef = z.looseObject({ id: z.string(), name: z.string(), is_default: z.boolean().optional() });
export type NotionTemplateRef = z.infer<typeof NotionTemplateRef>;
const NotionTemplateList = z.looseObject({
  templates: z.array(NotionTemplateRef),
  has_more: z.boolean().optional(),
  next_cursor: z.string().nullable().optional(),
});

export type NotionApiRecord = z.infer<typeof NotionListResponse>["results"][number];

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function headerValue(headers: Record<string, string>, target: string): string | undefined {
  const lower = target.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

function redactToken(text: string, token: string): string {
  return token ? text.split(token).join("[REDACTED]") : text;
}

function retryDelayMs(res: FetchResponse, attempt: number): number {
  if (res.status === 429) {
    const raw = headerValue(res.headers, "retry-after");
    if (raw !== undefined) {
      const sec = Number(raw);
      if (Number.isFinite(sec) && sec >= 0) return Math.ceil(sec * 1000);
    }
  }
  return 1000 * 2 ** (attempt - 1);
}

function parseJsonBody(bytes: Uint8Array): unknown {
  const raw = decoder.decode(bytes);
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function buildApiError(status: number, res: FetchResponse, token: string): AppError {
  const parsed = NotionErrorBody.safeParse(parseJsonBody(res.body));
  const body = parsed.success ? parsed.data : undefined;
  const requestId = body?.request_id ?? headerValue(res.headers, "x-request-id") ?? "unknown";
  const detail = redactToken(body?.message ?? `HTTP ${status}`, token);
  return new AppError(
    "IMPORT_SOURCE_FAILED",
    `Notion API error ${status} (request_id=${requestId}): ${detail}`,
    { status, requestId },
  );
}

function isRetryable(status: number, attempt: number): boolean {
  return attempt < MAX_TRIES && (status === 429 || status >= 500);
}

export interface NotionClient {
  getDatabase(databaseId: string): Promise<NotionDatabaseResponse>;
  getDataSource(dataSourceId: string): Promise<NotionDataSourceResponse>;
  queryDataSource(dataSourceId: string): Promise<NotionApiRecord[]>;
  getBlockChildren(blockId: string): Promise<NotionApiRecord[]>;
  /** A data source's database templates, in Notion's order. */
  listTemplates(dataSourceId: string): Promise<NotionTemplateRef[]>;
  getPage(pageId: string): Promise<NotionApiRecord>;
  /** The ids of a database's views, in Notion's order. */
  listViewIds(databaseId: string): Promise<string[]>;
  getView(viewId: string): Promise<NotionViewResponse>;
  /** Open comments whose parent is this page or block. */
  listComments(blockOrPageId: string): Promise<NotionApiRecord[]>;
}

type RequestJson = (method: "GET" | "POST", path: string, body?: unknown) => Promise<unknown>;

function createRequester(deps: NotionClientDeps): RequestJson {
  const base = (deps.apiBase ?? DEFAULT_API_BASE).replace(/\/+$/, "");
  const notionVersion = deps.notionVersion ?? DEFAULT_VERSION;
  const sleep = deps.sleep ?? defaultSleep;

  return async (method, path, body) => {
    const url = `${base}${path}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${deps.token}`,
      "Notion-Version": notionVersion,
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const serialized = body !== undefined ? JSON.stringify(body) : undefined;

    for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
      let res: FetchResponse;
      try {
        res = await deps.fetch.request({ method, url, headers, body: serialized, maxBytes: MAX_BYTES, timeoutMs: TIMEOUT_MS });
      } catch (err) {
        const msg = err instanceof FetchError || err instanceof Error ? err.message : "Fetch failed";
        throw new AppError("IMPORT_SOURCE_FAILED", redactToken(msg, deps.token));
      }
      if (res.status >= 200 && res.status < 300) {
        const json = parseJsonBody(res.body);
        if (json === undefined) throw new AppError("IMPORT_SOURCE_FAILED", `Invalid JSON from Notion API (${url})`);
        return json;
      }
      if (isRetryable(res.status, attempt)) {
        await sleep(retryDelayMs(res, attempt));
        continue;
      }
      throw buildApiError(res.status, res, deps.token);
    }
    throw new AppError("IMPORT_SOURCE_FAILED", `Notion API retries exhausted (${url})`);
  };
}

async function listViewIds(requestJson: RequestJson, databaseId: string): Promise<string[]> {
  const all: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const after = cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : "";
    const path = `/views?database_id=${encodeURIComponent(databaseId)}&page_size=${PAGE_SIZE}${after}`;
    const page = NotionListResponse.parse(await requestJson("GET", path));
    all.push(...page.results.map((result) => z.looseObject({ id: z.string() }).parse(result).id));
    if (!page.has_more || !page.next_cursor) return all;
    cursor = page.next_cursor;
  }
}

async function listTemplates(requestJson: RequestJson, dataSourceId: string): Promise<NotionTemplateRef[]> {
  const all: NotionTemplateRef[] = [];
  let cursor: string | undefined;
  for (;;) {
    const after = cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : "";
    const path = `/data_sources/${encodeURIComponent(dataSourceId)}/templates?page_size=${PAGE_SIZE}${after}`;
    const page = NotionTemplateList.parse(await requestJson("GET", path));
    all.push(...page.templates);
    if (!page.has_more || !page.next_cursor) return all;
    cursor = page.next_cursor;
  }
}

export function createNotionClient(deps: NotionClientDeps): NotionClient {
  const requestJson = createRequester(deps);

  return {
    async getDatabase(databaseId: string): Promise<NotionDatabaseResponse> {
      const json = await requestJson("GET", `/databases/${encodeURIComponent(databaseId)}`);
      return NotionDatabaseResponse.parse(json);
    },
    async getDataSource(dataSourceId: string): Promise<NotionDataSourceResponse> {
      const json = await requestJson("GET", `/data_sources/${encodeURIComponent(dataSourceId)}`);
      return NotionDataSourceResponse.parse(json);
    },
    async queryDataSource(dataSourceId: string): Promise<NotionApiRecord[]> {
      const all: NotionApiRecord[] = [];
      let cursor: string | undefined;
      for (;;) {
        const body = cursor ? { page_size: PAGE_SIZE, start_cursor: cursor } : { page_size: PAGE_SIZE };
        const page = NotionListResponse.parse(await requestJson("POST", `/data_sources/${encodeURIComponent(dataSourceId)}/query`, body));
        all.push(...page.results);
        if (!page.has_more || !page.next_cursor) return all;
        cursor = page.next_cursor;
      }
    },
    listViewIds: (databaseId: string) => listViewIds(requestJson, databaseId),
    listTemplates: (dataSourceId: string) => listTemplates(requestJson, dataSourceId),
    async getPage(pageId: string): Promise<NotionApiRecord> {
      return z.looseObject({}).parse(await requestJson("GET", `/pages/${encodeURIComponent(pageId)}`));
    },
    async getView(viewId: string): Promise<NotionViewResponse> {
      return NotionViewResponse.parse(await requestJson("GET", `/views/${encodeURIComponent(viewId)}`));
    },
    async listComments(blockOrPageId: string): Promise<NotionApiRecord[]> {
      const all: NotionApiRecord[] = [];
      let cursor: string | undefined;
      for (;;) {
        const after = cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : "";
        const path = `/comments?block_id=${encodeURIComponent(blockOrPageId)}&page_size=${PAGE_SIZE}${after}`;
        const page = NotionListResponse.parse(await requestJson("GET", path));
        all.push(...page.results);
        if (!page.has_more || !page.next_cursor) return all;
        cursor = page.next_cursor;
      }
    },
    async getBlockChildren(blockId: string): Promise<NotionApiRecord[]> {
      const all: NotionApiRecord[] = [];
      let cursor: string | undefined;
      for (;;) {
        const qs = cursor ? `?page_size=${PAGE_SIZE}&start_cursor=${encodeURIComponent(cursor)}` : `?page_size=${PAGE_SIZE}`;
        const page = NotionListResponse.parse(await requestJson("GET", `/blocks/${encodeURIComponent(blockId)}/children${qs}`));
        all.push(...page.results);
        if (!page.has_more || !page.next_cursor) return all;
        cursor = page.next_cursor;
      }
    },
  };
}
