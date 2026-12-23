import {
  CommentId,
  PageId,
  ThreadId,
  UserId,
  parseStoredEvent,
  type CommentBody,
  type WorkspaceId,
} from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedPage } from "../../../../test/harness/content.ts";
import { newId } from "../../../ids.ts";
import { assertEveryMethodIsOp } from "../../workspaces/index.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { seedMember, seedTeamMember, seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
import { getCommentForNotification, listPageParticipants, listThreadParticipants } from "./queries.ts";
import { createTestComments, seedCommentsWorld } from "./test-helpers.ts";

const db = getTestDb();
const t = createTestComments(db);
const { service } = t;

type World = Awaited<ReturnType<typeof seedCommentsWorld>>;
let world: World;
let otherWs: Awaited<ReturnType<typeof seedWorkspace>>;

const textBody = (text: string): CommentBody => ({ v: 1, spans: [{ type: "text", text }] });
const asOwner = (w: World = world, clientMutationId?: string) =>
  userCtx({ userId: w.ownerId, workspaceId: w.workspaceId, ...(clientMutationId === undefined ? {} : { clientMutationId }) });
const asMember = (clientMutationId?: string) =>
  userCtx({ userId: world.memberId, workspaceId: world.workspaceId, ...(clientMutationId === undefined ? {} : { clientMutationId }) });

async function queryRows<T>(sql: string, params: unknown[]): Promise<T[]> {
  return (await db.pool.query(sql, params)).rows;
}

beforeAll(async () => {
  world = await seedCommentsWorld(db);
  otherWs = await seedWorkspace(db);
});

afterAll(async () => {
  await closeTestDb();
});

describe("service coverage", () => {
  it("assertEveryMethodIsOp passes", () => {
    expect(() => assertEveryMethodIsOp(service)).not.toThrow();
  });
});

describe("activity team_id, replay, idempotency, workspace/team isolation", () => {
  it("writes activity with team_id on every verb, emits event after commit, and replays idempotently", async () => {
    const pageId = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const mutId = `mut-create-${newId()}`;
    const beforeMsg = t.messages.length;
    const { thread } = await service.createThread(asOwner(world, mutId), { pageId, blockId: "block-1", body: textBody("Hello") });
    const { thread: replayed } = await service.createThread(asOwner(world, mutId), { pageId, blockId: "block-1", body: textBody("Hello") });
    expect(replayed.id).toBe(thread.id);
    expect(t.messages.slice(beforeMsg)).toHaveLength(1);

    const { comment: replyComment } = await service.reply(asMember(), { threadId: thread.id, body: textBody("Reply") });
    const { thread: resolved } = await service.resolveThread(asOwner(), { threadId: thread.id, resolved: true });
    expect(resolved.version).toBe(2);
    await service.resolveThread(asOwner(), { threadId: thread.id, resolved: false });
    await service.updateComment(asMember(), { commentId: replyComment.id, body: textBody("Edited") });
    await service.deleteComment(asMember(), { commentId: replyComment.id });

    const targetIds = [thread.comments[0]?.id, replyComment.id, thread.id];
    const acts = await queryRows<{ verb: string; team_id: string | null; event: unknown }>(
      `SELECT verb, team_id, event FROM activity WHERE workspace_id = $1 AND target_id = ANY($2::text[]) ORDER BY seq ASC`,
      [world.workspaceId, targetIds],
    );
    expect(acts.map((a) => a.verb)).toEqual([
      "comment.created",
      "comment.created",
      "thread.resolved",
      "thread.reopened",
      "comment.edited",
      "comment.deleted",
    ]);
    for (const act of acts) {
      expect(act.team_id).toBe(world.teamId);
      expect(parseStoredEvent(act.event).teamId).toBe(world.teamId);
    }
    expect(await listThreadParticipants(db, { workspaceId: world.workspaceId, threadId: thread.id })).toHaveLength(2);
    expect(await listPageParticipants(db, { workspaceId: world.workspaceId, pageId })).toHaveLength(2);
  });

  it("returns 404 for other workspace page and private-team page as non-member", async () => {
    const foreignPage = await seedPage(db.orm, { workspaceId: otherWs.workspaceId, teamId: otherWs.teamId, createdBy: otherWs.userId });
    await expect(service.createThread(asOwner(), { pageId: foreignPage, body: textBody("x") })).rejects.toMatchObject({ code: "NOT_FOUND" });

    const privPage = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId: world.privateTeamId, createdBy: world.ownerId });
    await expect(service.createThread(asMember(), { pageId: privPage, body: textBody("x") })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("enforces expectedPageId on reply", async () => {
    const p1 = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const p2 = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const { thread } = await service.createThread(asOwner(), { pageId: p1, body: textBody("t") });
    await expect(service.reply(asOwner(), { threadId: thread.id, expectedPageId: p2, body: textBody("r") })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("mentions sanitization and diffing", () => {
  it("inserts & emits reader mentions, rewrites non-readers and foreign users to @unknown, and diffs on edit", async () => {
    const privPage = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId: world.privateTeamId, createdBy: world.ownerId });
    const { userId: reader2 } = await seedMember(db, { workspaceId: world.workspaceId });
    await seedTeamMember(db, { workspaceId: world.workspaceId, teamId: world.privateTeamId, userId: reader2, role: "member" });

    const beforeEmit = t.emittedMentions.length;
    const mutId = `mut-mention-${newId()}`;
    const body: CommentBody = {
      v: 1,
      spans: [
        { type: "mention", userId: world.ownerId },
        { type: "mention", userId: world.memberId },
        { type: "mention", userId: otherWs.userId },
      ],
    };
    const { thread } = await service.createThread(asOwner(world, mutId), { pageId: privPage, body });
    const cId = thread.comments[0]?.id;
    expect(thread.comments[0]?.body?.spans).toEqual([
      { type: "mention", userId: world.ownerId },
      { type: "text", text: "@unknown" },
      { type: "text", text: "@unknown" },
    ]);
    expect(t.emittedMentions.slice(beforeEmit)).toHaveLength(1);
    expect(t.emittedMentions[beforeEmit]?.mentionIds).toHaveLength(1);

    // Re-submit idempotent mutation emits nothing
    await service.createThread(asOwner(world, mutId), { pageId: privPage, body });
    expect(t.emittedMentions.slice(beforeEmit)).toHaveLength(1);

    // Edit adding reader2 emits once
    if (cId === undefined) throw new Error("missing comment");
    await service.updateComment(asOwner(), {
      commentId: cId,
      body: { v: 1, spans: [{ type: "mention", userId: world.ownerId }, { type: "mention", userId: reader2 }] },
    });
    expect(t.emittedMentions.slice(beforeEmit)).toHaveLength(2);
    expect(t.emittedMentions[beforeEmit + 1]?.mentionIds).toHaveLength(1);
  });
});

describe("permissions & cross-workspace isolation", () => {
  it("enforces author/admin checks, lost team access -> 404, and cross-workspace 404", async () => {
    const privTeam = await seedTeamMember(db, { workspaceId: world.workspaceId, teamId: world.privateTeamId, userId: world.memberId, role: "member" })
      .then(() => world.privateTeamId);
    const privPage = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId: privTeam, createdBy: world.ownerId });
    const { thread } = await service.createThread(asMember(), { pageId: privPage, body: textBody("by member") });
    const cId = thread.comments[0]?.id;
    if (cId === undefined) throw new Error("missing comment");

    // Readable non-author PATCH -> 403
    await expect(service.updateComment(asOwner(), { commentId: cId, body: textBody("hijack") })).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Remove member from private team -> lost access -> 404 on PATCH/DELETE/reply/resolve
    await db.pool.query(`DELETE FROM team_members WHERE workspace_id = $1 AND team_id = $2 AND user_id = $3`, [
      world.workspaceId,
      privTeam,
      world.memberId,
    ]);
    await expect(service.updateComment(asMember(), { commentId: cId, body: textBody("x") })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(service.deleteComment(asMember(), { commentId: cId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(service.reply(asMember(), { threadId: thread.id, body: textBody("x") })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(service.resolveThread(asMember(), { threadId: thread.id, resolved: true })).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Admin/owner DELETE -> 204 (void)
    await expect(service.deleteComment(asOwner(), { commentId: cId })).resolves.toBeUndefined();

    // Cross-workspace calls -> 404 without writing
    const foreignCtx = (workspaceId: WorkspaceId, userId: UserId) => userCtx({ userId, workspaceId });
    await expect(service.reply(foreignCtx(otherWs.workspaceId, otherWs.userId), { threadId: thread.id, body: textBody("x") })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(service.resolveThread(foreignCtx(otherWs.workspaceId, otherWs.userId), { threadId: thread.id, resolved: true })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(service.updateComment(foreignCtx(otherWs.workspaceId, otherWs.userId), { commentId: cId, body: textBody("x") })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(service.deleteComment(foreignCtx(otherWs.workspaceId, otherWs.userId), { commentId: cId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(service.listThreads(foreignCtx(otherWs.workspaceId, otherWs.userId), { pageId: privPage })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("delete clears body, mentions, notification read, and omits text from activity", () => {
  it("sets body NULL, deletes mentions, returns null from getCommentForNotification, and stores ids only", async () => {
    const pageId = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const secretText = "SUPER_SECRET_COMMENT_TEXT_XYZ";
    const { thread } = await service.createThread(asOwner(), {
      pageId,
      body: { v: 1, spans: [{ type: "text", text: secretText }, { type: "mention", userId: world.memberId }] },
    });
    const cId = CommentId.parse(thread.comments[0]?.id);
    expect(await getCommentForNotification(db, { workspaceId: world.workspaceId, commentId: cId })).not.toBeNull();

    await service.deleteComment(asOwner(), { commentId: cId });

    const [row] = await queryRows<{ body: unknown; deleted_at: Date | null }>(
      `SELECT body, deleted_at FROM comments WHERE id = $1`,
      [cId],
    );
    expect(row?.body).toBeNull();
    expect(row?.deleted_at).not.toBeNull();

    const mRows = await queryRows<{ id: string }>(`SELECT id FROM mentions WHERE comment_id = $1`, [cId]);
    expect(mRows).toHaveLength(0);

    const listed = await service.listThreads(asOwner(), { pageId });
    expect(listed.threads[0]?.comments[0]?.body).toBeNull();
    expect(await getCommentForNotification(db, { workspaceId: world.workspaceId, commentId: cId })).toBeNull();

    const actRows = await queryRows<{ diff: unknown; event: unknown }>(
      `SELECT diff, event FROM activity WHERE target_id = $1`,
      [cId],
    );
    for (const a of actRows) {
      expect(JSON.stringify(a)).not.toContain(secretText);
    }
  });
});

// Unused import guard check
void ThreadId;
void PageId;

describe("comment excerpt", () => {
  it("names the mentioned member instead of a placeholder", async () => {
    const mentioned = await seedUser(db, { email: `vo-${newId()}@example.test`, name: "VO search" });
    await seedMember(db, { workspaceId: world.workspaceId, userId: mentioned.id });
    const pageId = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const { thread } = await service.createThread(asOwner(), {
      pageId,
      body: { v: 1, spans: [{ type: "mention", userId: mentioned.id }, { type: "text", text: " please look" }] },
    });
    const commentId = CommentId.parse(thread.comments[0]?.id);
    const found = await getCommentForNotification(db, { workspaceId: world.workspaceId, commentId });
    expect(found?.excerpt).toBe("@VO search please look");
  });
});
