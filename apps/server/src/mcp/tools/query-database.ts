import {
  type PropertyDef,
  type QueryDatabaseInput as QueryDatabaseInputType,
  QueryDatabaseInput,
  QueryDatabaseOutput,
  type QueryDatabaseOutput as QueryDatabaseOutputType,
} from "@tn/core/contracts";
import { type QueryContext, runQuery, schemaOf } from "@tn/core/domain";
import { AppError } from "../../errors.ts";
import { type EmailIds, filterEmails, resolveFilter, resolveSorts } from "../refs.ts";
import { pageUrl, rowToJsonProps, toQueryRow, withNotice } from "../render.ts";
import { defineToolDef, type ToolEnv } from "../tool.ts";
import { resolveReadable, resolveReadableIn } from "./readable.ts";
import { resolveEmails } from "./person-emails.ts";

const encodeCursor = (offset: number): string => Buffer.from(String(offset)).toString("base64url");

function decodeCursor(raw: string | undefined): number {
  if (raw === undefined) return 0;
  const text = Buffer.from(raw, "base64url").toString("utf8");
  const offset = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new AppError("VALIDATION_FAILED", "Invalid cursor");
  }
  return offset;
}

async function resolveDatabaseAndView(env: ToolEnv, input: QueryDatabaseInputType) {
  const { database_id: databaseId, view_id: viewId, filter } = input;
  const { ctx, located } = await resolveReadable(env, databaseId);
  if (located.kind !== "database") throw new AppError("NOT_FOUND");
  if (viewId !== undefined) {
    const viewLoc = await resolveReadableIn(env, ctx, viewId);
    if (viewLoc.kind !== "view" || viewLoc.collectionId !== located.collectionId) {
      throw new AppError("NOT_FOUND");
    }
  }
  const [ws, col, rows, members] = await Promise.all([
    env.services.workspace(ctx),
    env.services.collection(ctx, located.collectionId),
    env.services.rows(ctx, located.collectionId),
    env.services.memberNames(ctx),
  ]);
  const view = viewId !== undefined ? col.views.find((v) => v.id === viewId) : undefined;
  if (viewId !== undefined && view === undefined) throw new AppError("NOT_FOUND");
  const people = new Map(members.map((m) => [m.userId, m.name]));
  const emails = await resolveEmails(env, ctx, filter === undefined ? [] : filterEmails(filter));
  return { emails, slug: ws.slug, defs: col.properties.map((p) => p.def), view, rows, me: env.principal.userId, people };
}

function runDatabaseQuery(
  opts: {
    defs: readonly PropertyDef[];
    viewConfig: { filter?: Parameters<typeof runQuery>[2]["filter"]; sorts?: Parameters<typeof runQuery>[2]["sorts"] } | undefined;
    rawRows: Awaited<ReturnType<ToolEnv["services"]["rows"]>>;
    input: QueryDatabaseInputType;
    queryCtx: QueryContext;
    slug: string;
    appUrl: string;
    emails: EmailIds;
  },
): QueryDatabaseOutputType {
  const filter = opts.input.filter !== undefined ? resolveFilter(opts.defs, opts.input.filter, opts.emails) : opts.viewConfig?.filter;
  const sorts = opts.input.sorts !== undefined ? resolveSorts(opts.defs, opts.input.sorts) : opts.viewConfig?.sorts;
  const rowMap = new Map(opts.rawRows.map((r) => [r.id, r]));
  const queryRows = opts.rawRows.map(toQueryRow);
  const matched = runQuery(queryRows, schemaOf(opts.defs), {
    ...(filter !== undefined ? { filter } : {}),
    ...(sorts !== undefined ? { sorts } : {}),
    ctx: opts.queryCtx,
  });
  const offset = decodeCursor(opts.input.cursor);
  const page = matched.slice(offset, offset + opts.input.limit);
  const next_cursor = offset + page.length < matched.length ? encodeCursor(offset + page.length) : null;
  const rows = page.flatMap((qr) => {
    const raw = rowMap.get(qr.id);
    if (raw === undefined) return [];
    return [{ id: raw.id, title: raw.title, url: pageUrl(opts.appUrl, opts.slug, raw.id), properties: rowToJsonProps(opts.defs, raw, { people: opts.queryCtx.people ?? new Map(), links: { related: opts.queryCtx.related ?? new Map(), url: (id) => pageUrl(opts.appUrl, opts.slug, id) } }) }];
  });
  return withNotice({ rows, next_cursor });
}

export const queryDatabaseTool = defineToolDef({
  name: "query_database",
  input: QueryDatabaseInput,
  output: QueryDatabaseOutput,
  write: false,
  async run(env, input) {
    const { slug, defs, view, rows, me, people, emails } = await resolveDatabaseAndView(env, input);
    const queryCtx: QueryContext = { now: env.now(), zone: env.zone, weekStart: 1, me, people, related: rows[0]?.related ?? new Map() };
    return runDatabaseQuery({
      defs,
      viewConfig: view?.config,
      rawRows: rows,
      input,
      queryCtx,
      slug,
      appUrl: env.appUrl,
      emails,
    });
  },
});
