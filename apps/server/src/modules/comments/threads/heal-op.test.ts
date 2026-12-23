import type { CommentBody, PageId, Thread } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type * as Y from "yjs";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { newId } from "../../../ids.ts";
import { userCtx } from "../../workspaces/test-helpers.ts";
import { around, paragraphs, xmlText } from "../anchors/test-doc.ts";
import { rangeInput, saveDoc, seedBody } from "./anchor-test-helpers.ts";
import { getThreadScoped } from "./repo.ts";
import { createTestComments, seedCommentsWorld } from "./test-helpers.ts";

const db = getTestDb();
const t = createTestComments(db);
const { service } = t;
let world: Awaited<ReturnType<typeof seedCommentsWorld>>;

beforeAll(async () => {
  world = await seedCommentsWorld(db);
});
afterAll(async () => {
  await closeTestDb();
});

const body: CommentBody = { v: 1, spans: [{ type: "text", text: "note" }] };
const QUOTE = "quick brown fox";
const asOwner = (clientMutationId?: string) =>
  userCtx({ userId: world.ownerId, workspaceId: world.workspaceId, ...(clientMutationId === undefined ? {} : { clientMutationId }) });
const asMember = () => userCtx({ userId: world.memberId, workspaceId: world.workspaceId });

/** A page with one range thread on `QUOTE` in block `a`. */
async function anchored(doc: Y.Doc = paragraphs(["a", `the ${QUOTE}`]), teamId = world.teamId) {
  const pageId = await seedBody(db, { ...world, teamId }, doc);
  const { thread } = await service.createThread(asOwner(), { pageId, anchor: rangeInput(doc, "a", QUOTE), body });
  return { doc, pageId, thread };
}

/** Rewrites block `a` as new items (what a split, merge or replace does), so the stored anchor breaks. */
async function rewrite(page: { doc: Y.Doc; pageId: PageId }, text = `now the ${QUOTE}`) {
  const target = xmlText(page.doc, "a");
  target.delete(0, target.length);
  target.insert(0, text);
  await saveDoc(db, page.pageId, page.doc);
}

const item = (thread: Thread, doc: Y.Doc, blockId = "a") => ({
  threadId: thread.id,
  version: thread.version,
  ...around(doc, blockId, QUOTE),
});
const stored = (thread: Thread) => getThreadScoped(db, world.workspaceId, thread.id);

describe("healAnchors", () => {
  it("heals a broken anchor with one activity row and event, and replays a retry", async () => {
    const page = await anchored();
    await rewrite(page);
    const mutation = `heal-${newId()}`;
    const input = { pageId: page.pageId, heals: [item(page.thread, page.doc)] };
    const messages = t.messages.length;
    const { results } = await service.healAnchors(asOwner(mutation), input);
    expect(results).toMatchObject([{ status: "healed", thread: { version: page.thread.version + 1 } }]);
    expect(results[0]?.thread?.anchor).toMatchObject({ start: input.heals[0]?.start, quote: QUOTE });
    const rows = (await db.pool.query("SELECT verb, target_id, event FROM activity WHERE client_mutation_id = $1", [mutation])).rows;
    expect(rows).toMatchObject([
      { verb: "thread.anchors_healed", target_id: page.pageId, event: { event: "comment.anchors_healed", threadIds: [page.thread.id] } },
    ]);
    expect(t.messages).toHaveLength(messages + 1);
    const again = await service.healAnchors(asOwner(mutation), input);
    expect(again.results).toMatchObject([{ status: "healed" }]);
    expect(t.messages).toHaveLength(messages + 1);
  });

  it("keeps a refused item refused when a partly healed call is retried", async () => {
    const page = await anchored(paragraphs(["a", `the ${QUOTE}`], ["x", "gap"], ["y", "gap"], ["b", `a ${QUOTE}`]));
    const input = { pageId: page.pageId, anchor: rangeInput(page.doc, "b", QUOTE), body };
    const { thread: healthy } = await service.createThread(asOwner(), input);
    await rewrite(page);
    const mutation = `heal-${newId()}`;
    const heal = { pageId: page.pageId, heals: [item(page.thread, page.doc), item(healthy, page.doc, "b")] };
    const first = await service.healAnchors(asOwner(mutation), heal);
    expect(first.results).toMatchObject([{ status: "healed" }, { status: "rejected", code: "ANCHOR_HEAL_REFUSED" }]);
    const again = await service.healAnchors(asOwner(mutation), heal);
    expect(again.results).toMatchObject([{ status: "healed" }, { status: "rejected", code: "ANCHOR_HEAL_REFUSED" }]);
    expect(again.results[1]?.thread).toBeUndefined();
  });

  it("answers stale, resolved, non-range and healthy items without writing", async () => {
    const page = await anchored();
    const { thread: block } = await service.createThread(asOwner(), { pageId: page.pageId, blockId: "a", body });
    const messages = t.messages.length;
    const run = (heal: ReturnType<typeof item>) =>
      service.healAnchors(asOwner(), { pageId: page.pageId, heals: [heal] }).then((r) => r.results[0]);
    expect(await run({ ...item(page.thread, page.doc), version: 99 })).toMatchObject({ status: "stale", thread: { id: page.thread.id } });
    expect(await run(item(page.thread, page.doc))).toMatchObject({ code: "ANCHOR_HEAL_REFUSED", details: { reason: "healthy" } });
    expect(await run(item(block, page.doc))).toMatchObject({ status: "rejected", code: "VALIDATION_FAILED" });
    expect(t.messages).toHaveLength(messages);
    const { thread: resolved } = await service.resolveThread(asOwner(), { threadId: page.thread.id, resolved: true });
    expect(await run(item(resolved, page.doc))).toMatchObject({ code: "THREAD_RESOLVED" });
    expect((await stored(page.thread))?.anchor).toEqual(page.thread.anchor);
  });

  it("refuses an ambiguous target", async () => {
    const page = await anchored(paragraphs(["x", `one ${QUOTE}`], ["a", `the ${QUOTE}`], ["y", `two ${QUOTE}`]));
    await rewrite(page, "gone");
    const { results } = await service.healAnchors(asOwner(), { pageId: page.pageId, heals: [item(page.thread, page.doc, "x")] });
    expect(results).toMatchObject([{ status: "rejected", details: { reason: "ambiguous" } }]);
    expect(results[0]?.thread).toBeUndefined();
  });

  it("answers NOT_FOUND, and nothing else, for a thread of another page", async () => {
    const mine = await anchored();
    const secret = await anchored(undefined, world.privateTeamId);
    const readable = await anchored();
    await rewrite(secret);
    await rewrite(readable);
    const messages = t.messages.length;
    const { results } = await service.healAnchors(asMember(), {
      pageId: mine.pageId,
      heals: [item(secret.thread, secret.doc), { ...item(readable.thread, readable.doc), version: 99 }],
    });
    expect(results).toEqual([
      { threadId: secret.thread.id, status: "rejected", code: "NOT_FOUND" },
      { threadId: readable.thread.id, status: "rejected", code: "NOT_FOUND" },
    ]);
    expect(await stored(secret.thread)).toMatchObject({ version: secret.thread.version, anchor: secret.thread.anchor });
    expect(t.messages).toHaveLength(messages);
    await expect(service.healAnchors(asMember(), { pageId: secret.pageId, heals: [item(secret.thread, secret.doc)] })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
