import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../test/harness/db.ts";

async function seedWorkspace(): Promise<string> {
  const userId = randomUUID();
  const workspaceId = randomUUID();
  const pool = getTestDb().pool;
  await pool.query(`INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, 'U', $2, true)`, [
    userId,
    `${userId}@test.local`,
  ]);
  await pool.query(`INSERT INTO workspaces (id, slug, name, kind, created_by) VALUES ($1, $2, 'WS', 'shared', $3)`, [
    workspaceId,
    `ws-${workspaceId}`,
    userId,
  ]);
  return workspaceId;
}

describe("comments & notifications schema", () => {
  afterAll(async () => {
    await closeTestDb();
  });

  it("rejects a mention whose (workspace_id, comment_id) points at another workspace's comment", async () => {
    const pool = getTestDb().pool;
    const ws1 = await seedWorkspace();
    const ws2 = await seedWorkspace();
    const threadId = randomUUID();
    const commentId = randomUUID();
    const pageId = randomUUID();
    await pool.query(
      `INSERT INTO comment_threads (id, workspace_id, page_id, created_by, anchor, last_activity_at)
         VALUES ($1, $2, $3, $4, '{"v":1,"kind":"page"}', now())`,
      [threadId, ws1, pageId, randomUUID()],
    );
    await pool.query(
      `INSERT INTO comments (id, workspace_id, thread_id, author_id, actor_kind, body) VALUES ($1, $2, $3, $4, 'user', '{"v":1}')`,
      [commentId, ws1, threadId, randomUUID()],
    );
    const insert = (workspaceId: string): Promise<unknown> =>
      pool.query(
        `INSERT INTO mentions (id, workspace_id, page_id, user_id, source_key, comment_id) VALUES ($1, $2, $3, $4, $5, $6)`,
        [randomUUID(), workspaceId, pageId, randomUUID(), `comment:${commentId}`, commentId],
      );

    await expect(insert(ws2)).rejects.toMatchObject({ code: "23503", constraint: "mentions_comment_fk" });
    await expect(insert(ws1)).resolves.toBeDefined();
  });
});
