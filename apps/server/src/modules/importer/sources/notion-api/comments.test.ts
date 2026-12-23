import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DOC_FRAGMENT, parseNotionExport, type NotionExport, type PageId, type ImportReport } from "@tn/core/contracts";
import * as Y from "yjs";
import { FIXED_NOW } from "../../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../../test/harness/db.ts";
import { newId } from "../../../../ids.ts";
import { createRecordedFetch, type RecordedEntry } from "../../../../infra/fetch/recorded.ts";
import {
  createCommentsService,
  createMentionHooks,
  getCommentForNotification,
  getMentionsForNotification,
  listPageParticipants,
  listThreadParticipants,
} from "../../../comments/index.ts";
import { getPropertySchemas } from "../../../content/index.ts";
import { getUsersByIds } from "../../../identity/index.ts";
import {
  createAfterActivityHandler,
  createEffectiveWatchers,
  createRecipientAccess,
  registerFanoutJobs,
} from "../../../notifications/index.ts";
import { createWorkspaceAccess, getWorkspaceRow, listMemberIds } from "../../../workspaces/index.ts";
import { seedMember, seedWorkspace, userCtx } from "../../../workspaces/test-helpers.ts";
import { startImportHarness, type ImportHarness } from "../../__parity__/harness.ts";
import type { ImportService, NotionCommentSource } from "../../types.ts";
import { loadFixtureExport } from "../fixture.ts";
import { createNotionCommentSource } from "./comments.ts";

const db = getTestDb();
let h: ImportHarness;
let fixture: NotionExport;
let comments: ReturnType<typeof createCommentsService>;
let importer: ImportService;

beforeAll(async () => {
  fixture = await loadFixtureExport();
  h = await startImportHarness();
  comments = commentsWith({ pool: db.pool, jobs: noJobs, bus: noBus, newId, afterActivity: [] });
  importer = h.makeImporter({ comments });
}, 120_000);

function commentsWith(write: Parameters<typeof createCommentsService>[0]["write"]) {
  return createCommentsService({
    write,
    db,
    pages: h.pagesPort,
    workspaces: createWorkspaceAccess({ orm: db.orm }),
    docs: {
      readYDocFlushed: async (_ctx, pageId) => {
        const { rows } = await db.pool.query<{ ydoc: Buffer }>("SELECT ydoc FROM page_docs WHERE page_id = $1", [pageId]);
        if (rows[0] === undefined) return null;
        const doc = new Y.Doc();
        Y.applyUpdate(doc, rows[0].ydoc);
        return doc;
      },
    },
    getUsersByIds: (d, ids) => getUsersByIds({ ...db, orm: d.orm }, [...ids]),
    mentionHooks: createMentionHooks(),
    now: () => FIXED_NOW,
    newId,
  });
}

afterAll(async () => {
  await h.close();
  await closeTestDb();
});

const noJobs = {
  enqueue: async () => undefined,
  register: async () => undefined,
  schedule: async () => undefined,
  start: async () => undefined,
  stop: async () => undefined,
};
const noBus = { publish: () => undefined, subscribe: () => () => undefined, close: async () => undefined };

const text = (id: string, value: string) => ({ type: "paragraph", notionBlockId: id, content: [{ type: "text", text: value }] });

/** A fresh workspace and a two-row export; `row-a` holds the commented blocks. */
async function world(
  blocks: unknown[] = [text("blk-1", "Intro"), text("blk-2", "More")],
  using: { importer: ImportService } = { importer },
) {
  const ws = await seedWorkspace(db);
  const ctx = userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
  const [a, b] = fixture.rows;
  const exportOf = (body: unknown[]) =>
    parseNotionExport({ ...fixture, rows: [{ ...a, id: "row-a" }, { ...b, id: "row-b" }], bodies: { "row-a": body } });
  const run = (from: NotionCommentSource, refreshBodies = false, body = blocks): Promise<ImportReport> =>
    using.importer.run(ctx, {
      source: exportOf(body),
      workspaceId: ws.workspaceId,
      teamId: ws.teamId,
      dryRun: false,
      refreshBodies,
      refreshViews: false,
      comments: from,
    });
  const threads = async () => {
    const { rows } = await db.pool.query<{ page_id: PageId }>(
      "SELECT DISTINCT page_id FROM comment_threads WHERE workspace_id = $1",
      [ws.workspaceId],
    );
    const all = await Promise.all(rows.map((r) => comments.listThreads(ctx, { pageId: r.page_id, includeResolved: true })));
    return all.flatMap((r) => r.threads);
  };
  return { ws, ctx, run, threads };
}

async function recorded(): Promise<RecordedEntry[]> {
  return JSON.parse(await readFile(new URL("./__recorded__/comments-small.json", import.meta.url), "utf8")) as RecordedEntry[];
}

const sourceOf = (entries: RecordedEntry[]) =>
  createNotionCommentSource({ fetch: createRecordedFetch(entries), token: "t", sleep: async () => undefined });

const textsOf = (thread: { comments: ReadonlyArray<{ body: { spans: ReadonlyArray<object> } | null }> }) =>
  thread.comments.map((c) => (c.body?.spans ?? []).map((s) => ("text" in s ? String(s.text) : "")).join(""));

/** The real notifications hook and `notify-activity` handler over an in-memory job queue. */
async function notificationWiring() {
  const enqueued: { name: string; payload: unknown }[] = [];
  const handlers = new Map<string, (payload: never) => Promise<void>>();
  const jobs = {
    ...noJobs,
    enqueue: async (_tx: unknown, name: string, payload: unknown) => void enqueued.push({ name, payload }),
  };
  const recipientAccess = createRecipientAccess({
    pages: h.pagesPort,
    workspaces: createWorkspaceAccess({ orm: db.orm }),
  });
  // No page creator or editors: only participation can make the importer a recipient.
  const effectiveWatchers = createEffectiveWatchers({
    getPageCreator: async () => null,
    recentEditors: async () => [],
    recipientAccess,
  });
  await registerFanoutJobs(
    { register: async (job) => void handlers.set(job.name, (payload) => job.handler(payload, { jobId: job.name })) },
    {
      db,
      jobs,
      bus: noBus,
      recipientAccess,
      effectiveWatchers,
      getCommentForNotification,
      getMentionsForNotification,
      listThreadParticipants,
      listPageParticipants,
      getPropertySchemas,
      inboxRender: {
        recipientAccess,
        getWorkspaceRow,
        listMemberIds,
        getUsersByIds: async () => [],
        getPagesMeta: async () => new Map(),
        getCommentForNotification,
        getPropertySchemas,
        getBlockExcerpts: async () => new Map(),
      },
      newId,
      now: () => FIXED_NOW,
      log: { warn: () => undefined },
    },
  );
  const afterActivity = [createAfterActivityHandler({ jobs })];
  const write = { pool: db.pool, jobs, bus: noBus, newId, afterActivity };
  const drain = async () => {
    for (const job of enqueued.splice(0)) await handlers.get(job.name)?.(job.payload as never);
  };
  return { write, enqueued, drain };
}

describe("Notion comment import", { timeout: 60_000 }, () => {
  it("maps page and block discussions silently, and a re-run adds nothing", async () => {
    const w = await world();
    const report = await w.run(sourceOf(await recorded()));
    expect(report.warnings).toContain("You are the author of 3 imported comments and will be notified of replies.");

    const threads = await w.threads();
    const page = threads.find((t) => t.anchor.kind === "page");
    const block = threads.find((t) => t.anchor.kind === "block");
    expect(threads).toHaveLength(2);
    expect(page && textsOf(page)).toEqual(["Sam · 2026-09-01: Page note", "Alex · 2026-09-02: Second thought"]);
    expect(block && textsOf(block)).toEqual(["Sam · 2026-09-03: On the intro"]);
    expect(block?.blockId).not.toBeNull();

    const { rows } = await db.orm.execute<{ diff: unknown }>(
      sql`SELECT diff FROM activity WHERE workspace_id = ${w.ws.workspaceId} AND verb = 'comment.created'`,
    );
    expect(rows.map((r) => r.diff)).toEqual(Array(3).fill({ v: 1, imported: true }));

    const again = await w.run(sourceOf(await recorded()));
    expect(again.warnings.filter((x) => x.includes("imported comments"))).toEqual([]);
    expect((await w.threads()).flatMap((t) => t.comments)).toHaveLength(3);
  });

  it("imports silently, and a later normal reply on an imported thread notifies the importing user", async () => {
    const fanout = await notificationWiring();
    const service = commentsWith(fanout.write);
    const w = await world(undefined, { importer: h.makeImporter({ comments: service }) });
    await w.run(sourceOf(await recorded()));
    expect(fanout.enqueued).toEqual([]);

    const { userId } = await seedMember(db, { workspaceId: w.ws.workspaceId });
    const page = (await w.threads()).find((t) => t.anchor.kind === "page")!;
    await service.reply(userCtx({ userId, workspaceId: w.ws.workspaceId, clientMutationId: `reply-${newId()}` }), {
      threadId: page.id,
      body: { v: 1, spans: [{ type: "text", text: "agreed" }] },
    });
    expect(fanout.enqueued.map((j) => j.name)).toEqual(["notify-activity"]);

    await fanout.drain();
    const { rows } = await db.pool.query<{ user_id: string }>(
      "SELECT user_id FROM notifications WHERE workspace_id = $1",
      [w.ws.workspaceId],
    );
    expect(rows.map((r) => r.user_id)).toContain(w.ws.userId);
  });

  it("keeps a block thread on a block of the doc when bodies are refreshed", async () => {
    const w = await world();
    await w.run(sourceOf(await recorded()));
    await w.run(sourceOf(await recorded()), true);

    const block = (await w.threads()).find((t) => t.anchor.kind === "block")!;
    const { rows } = await db.pool.query<{ ydoc: Buffer }>(
      "SELECT d.ydoc FROM page_docs d JOIN comment_threads t ON t.page_id = d.page_id WHERE t.id = $1",
      [block.id],
    );
    const doc = new Y.Doc();
    Y.applyUpdate(doc, rows[0]!.ydoc);
    expect(doc.getXmlFragment(DOC_FRAGMENT).toString()).toContain(`id="${block.blockId}"`);
    expect(block.blockId).toBe("blk1");
  });

  it("skips a block and a comment it cannot read, and still imports the rest", async () => {
    const w = await world();
    const entries = await recorded();
    (entries[0]!.response as { results: unknown[] }).results.push({ id: "odd" });
    entries[1] = { ...entries[1]!, status: 404, response: { message: "Could not find block" } };
    const report = await w.run(sourceOf(entries));

    expect(report.rows.created).toBe(2);
    expect(report.warnings).toContain("comments not imported for 0 pages/1 blocks (1 unreadable comments skipped)");
    expect((await w.threads()).map((t) => t.anchor.kind)).toEqual(["page"]);
  });

  it("writes again when a comment was committed without its ref and then deleted", async () => {
    const w = await world();
    await w.run(sourceOf(await recorded()));
    const id = [w.ws.workspaceId];
    await db.pool.query("DELETE FROM external_refs WHERE workspace_id = $1 AND target_type = 'comment'", id);
    await db.pool.query("DELETE FROM comment_threads WHERE workspace_id = $1", id);

    await w.run(sourceOf(await recorded()));
    expect((await w.threads()).flatMap((t) => t.comments)).toHaveLength(3);
  });

  it("appends new replies, and puts a discussion on an unwritten block on the page", async () => {
    const w = await world();
    await w.run(sourceOf(await recorded()));
    const entries = await recorded();
    const results = (i: number) => (entries[i]!.response as { results: Record<string, unknown>[] }).results;
    const extra = (id: string, discussion: string) => ({
      id,
      discussion_id: discussion,
      created_time: "2026-09-09T10:00:00.000Z",
      rich_text: [{ plain_text: "@Sam later" }],
    });
    results(1).push(extra("c0000000-0000-4000-8000-000000000004", "d-block"));
    results(2).push(extra("c0000000-0000-4000-8000-000000000005", "d-new"));
    // `blk-3` is new in Notion: this run does not rewrite the body, so the doc has no such block.
    const added = extra("c0000000-0000-4000-8000-000000000006", "d-added");
    entries.push({ ...entries[1]!, url: entries[1]!.url.replace("blk-1", "blk-3"), response: { results: [added], has_more: false } });
    await w.run(sourceOf(entries), false, [text("blk-1", "Intro"), text("blk-2", "More"), text("blk-3", "Added")]);

    const threads = await w.threads();
    expect(threads).toHaveLength(4);
    expect(threads.find((t) => t.blockId === "blk1")?.comments).toHaveLength(2);
    // A new discussion on a block an earlier run wrote still lands on that block.
    expect(threads.find((t) => t.blockId === "blk2")?.comments).toHaveLength(1);
    const orphanBlock = threads.map(textsOf).find((t) => t[0]?.startsWith("(on a block) "));
    expect(orphanBlock).toEqual(["(on a block) Notion user · 2026-09-09: @Sam later"]);
    expect(threads.filter((t) => t.anchor.kind === "page")).toHaveLength(2);
  });

  it("stops block calls at the budget and says how many blocks were left", async () => {
    const w = await world(Array.from({ length: 302 }, (_, i) => text(`b${i}`, "x")));
    let calls = 0;
    const report = await w.run({
      listComments: async () => {
        calls += 1;
        return [];
      },
    });
    expect(calls).toBe(302);
    expect(report.warnings).toContain("block comments not imported for 2 blocks");
  });

  it("reports a missing read-comments capability once and still imports", async () => {
    const w = await world();
    const entry: RecordedEntry = {
      method: "GET",
      url: "https://api.notion.com/v1/comments?block_id=row-a&page_size=100",
      status: 403,
      response: { message: "Insufficient permissions" },
    };
    const report = await w.run(sourceOf([entry]));
    expect(report.rows.created).toBe(2);
    expect(report.warnings.filter((x) => x.includes("read comments"))).toHaveLength(1);
  });
});
