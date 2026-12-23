import {
  CollectionId,
  DateValue,
  DeriveRowSearchV1,
  type PropertyDefParsed,
  type PropertyValue,
  type Row,
} from "@tn/core/contracts";
import { filesText, textFromValue } from "@tn/core/domain";
import type { Db } from "../../../db/client.ts";
import { scoped, scopedRead } from "../../../db/scoped.ts";
import { runInTx, type WriteTx } from "../../../db/tx.ts";
import type { JobSpec } from "../../../infra/jobs/port.ts";
import { loadCollectionSchema, toRow, type RawRowPage } from "../schema/read.ts";
import { loadRowsForSearch, writeSearchText } from "./repo.ts";

export const SEARCH_PROPS_MAX_BYTES = 65_536;

function truncateUtf8(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  const buf = Buffer.from(text, "utf8").subarray(0, maxBytes);
  // Trim trailing incomplete UTF-8 continuation bytes so we never emit replacement chars.
  let end = buf.length;
  while (end > 0) {
    const byte = buf[end - 1];
    if (byte === undefined || (byte & 0xc0) !== 0x80) break;
    end -= 1;
  }
  if (end > 0) {
    const lead = buf[end - 1];
    if (lead !== undefined && (lead & 0x80) !== 0) {
      const expected = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
      if (buf.length - end + 1 < expected) end -= 1;
    }
  }
  return buf.subarray(0, end).toString("utf8");
}

function optionName(def: Extract<PropertyDefParsed, { type: "select" | "status" }>, val: PropertyValue): string {
  if (typeof val !== "string") return "";
  return def.config.options.find((opt) => opt.id === val)?.name ?? "";
}

function dateSearchPart(val: PropertyValue): string {
  const parsed = DateValue.safeParse(val);
  if (!parsed.success) return "";
  return parsed.data.end === undefined ? parsed.data.start : `${parsed.data.start} ${parsed.data.end}`;
}

function scalarSearchPart(type: PropertyDefParsed["type"], val: PropertyValue): string {
  switch (type) {
    case "title":
    case "text":
      return textFromValue(val);
    case "number":
      return typeof val === "number" ? String(val) : "";
    case "email":
    case "phone":
    case "url":
      return typeof val === "string" ? val : "";
    case "date":
      return dateSearchPart(val);
    case "files":
      return filesText(val);
    default:
      return "";
  }
}

function propertySearchPart(def: PropertyDefParsed, val: PropertyValue): string {
  if (def.type === "select" || def.type === "status") return optionName(def, val);
  if (def.type === "multi_select") {
    return Array.isArray(val) ? val.flatMap((id) => def.config.options.find((o) => o.id === id)?.name ?? []).join(" ") : "";
  }
  return scalarSearchPart(def.type, val);
}

/**
 * Pure builder: extracts searchable text from live properties (option names, plain text,
 * url, ISO dates, numbers), excludes deleted/non-live properties, and caps at 64 KiB.
 */
export function rowSearchText(row: Pick<Row, "props">, liveProperties: readonly PropertyDefParsed[]): string {
  const parts: string[] = [];
  for (const def of liveProperties) {
    const val = row.props[def.id];
    if (val === undefined) continue;
    const part = propertySearchPart(def, val).trim();
    if (part.length > 0) parts.push(part);
  }
  return truncateUtf8(parts.join(" "), SEARCH_PROPS_MAX_BYTES);
}

/**
 * Jobs run in parallel: without this, one that read a row before a later edit could write after the job
 * for that edit. Taken once per id, in key order, so two overlapping batches cannot deadlock; released at commit.
 */
export async function lockRows(tx: WriteTx, rowIds: DeriveRowSearchV1["rowIds"]): Promise<void> {
  await tx.client.query(
    `SELECT pg_advisory_xact_lock(k)
       FROM unnest(ARRAY(SELECT DISTINCT hashtextextended('row-search:' || id, 0) FROM unnest($1::text[]) AS id ORDER BY 1))
            WITH ORDINALITY AS t(k, n)
      ORDER BY n`,
    [rowIds],
  );
}

/** Recomputes and writes `pages.search_props_text` for a batch of rows (derived data, no `withWrite`). */
export function deriveRowSearchHandler(deps: { db: Pick<Db, "pool" | "orm"> }) {
  return async (payload: DeriveRowSearchV1): Promise<void> => {
    await runInTx(deps.db.pool, async (tx) => {
      await lockRows(tx, payload.rowIds);
      const read = scopedRead(tx.orm, payload.workspaceId);
      const rawRows = await loadRowsForSearch(read, payload.rowIds);
      if (rawRows.length === 0) return;

      const byCollection = new Map<CollectionId, RawRowPage[]>();
      for (const raw of rawRows) {
        if (raw.collectionId === null) continue;
        const cid = CollectionId.parse(raw.collectionId);
        const list = byCollection.get(cid) ?? [];
        list.push(raw);
        byCollection.set(cid, list);
      }

      const updates: Array<{ rowId: Row["id"]; text: string }> = [];
      for (const [collectionId, rows] of byCollection) {
        const schema = await loadCollectionSchema(read, collectionId);
        if (schema === null || schema.trashedAt !== null) continue;
        for (const raw of rows) {
          const wire = toRow(raw, schema);
          updates.push({ rowId: wire.id, text: rowSearchText(wire, schema.properties) });
        }
      }

      const s = scoped(tx, payload.workspaceId);
      for (const item of updates) {
        await writeSearchText(s, item.rowId, item.text);
      }
    });
  };
}

export function deriveRowSearchJob(deps: { db: Pick<Db, "pool" | "orm"> }): JobSpec<DeriveRowSearchV1> {
  return {
    name: "derive-row-search",
    schema: DeriveRowSearchV1,
    concurrency: 4,
    burst: true,
    handler: deriveRowSearchHandler(deps),
  };
}
