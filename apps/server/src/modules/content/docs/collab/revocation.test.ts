import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedPage } from "../../../../../test/harness/content.ts";
import { closeTestDb, getTestDb } from "../../../../../test/harness/db.ts";
import { seedTeam, seedTeamMember } from "../../../workspaces/test-helpers.ts";
import { pages } from "../../pages/tables.ts";
import type { Scheduler } from "./revalidate.ts";
import { connectClient, seedWorld, startHarness, type Client, type Harness, type World } from "./test-helpers.ts";

/** A revalidation timer the test fires by hand; `fire()` resolves once the whole pass finished and re-armed. */
function manualScheduler() {
  let pending: (() => void) | undefined;
  let rearmed: (() => void) | undefined;
  const delays: number[] = [];
  const schedule: Scheduler = (fn, ms) => {
    delays.push(ms);
    pending = fn;
    rearmed?.();
    return () => {
      pending = undefined;
    };
  };
  return {
    schedule,
    delays,
    fire(): Promise<void> {
      const fn = pending;
      pending = undefined;
      const done = new Promise<void>((resolve) => {
        rearmed = resolve;
      });
      fn?.();
      return done;
    },
  };
}

const ticker = manualScheduler();
let h: Harness;

beforeAll(async () => {
  h = await startHarness({ schedule: ticker.schedule });
});

afterAll(async () => {
  await h.close();
  await closeTestDb();
});

const db = () => getTestDb();

async function connectBoth(w: World, pageId = w.pageId): Promise<{ owner: Client; member: Client; memberCookie: string }> {
  const memberCookie = h.signIn(w.member);
  const owner = connectClient(h, { cookie: h.signIn(w.owner), user: w.owner, pageId });
  const member = connectClient(h, { cookie: memberCookie, user: w.member, pageId });
  await Promise.all([owner.synced, member.synced]);
  return { owner, member, memberCookie };
}

/** Moves pages into a private team only the owner belongs to. */
async function moveToPrivateTeam(w: World, pageIds: readonly string[]): Promise<void> {
  const team = await seedTeam(db(), { workspaceId: w.workspaceId, name: `Secret ${w.pageId}`, visibility: "private" });
  await seedTeamMember(db(), { workspaceId: w.workspaceId, teamId: team, userId: w.owner.id });
  await db().orm.update(pages).set({ teamId: team }).where(inArray(pages.id, [...pageIds]));
}

describe("hooks", () => {
  it("closeUserConnections closes that user's sockets and leaves others open", async () => {
    const w = await seedWorld();
    const { owner, member } = await connectBoth(w);
    await h.collab.closeUserConnections(w.member.id);
    expect(await member.socketClosed).toBe(4403);
    await h.barrier(owner);
  });

  it("closeUserConnections for another workspace closes nothing", async () => {
    const w = await seedWorld();
    const other = await seedWorld();
    const { member } = await connectBoth(w);
    await h.collab.closeUserConnections(w.member.id, other.workspaceId);
    await h.barrier(member);
    await h.collab.closeUserConnections(w.member.id, w.workspaceId);
    expect(await member.socketClosed).toBe(4403);
  });

  it("closeSessionConnections closes the sockets of that session", async () => {
    const w = await seedWorld();
    const { owner, member, memberCookie } = await connectBoth(w);
    await h.collab.closeSessionConnections(await h.sessionIdOf(memberCookie));
    expect(await member.socketClosed).toBe(4403);
    await h.barrier(owner);
  });

  it("recheckPageConnections closes a non-member after the page's parent moved into a private team", async () => {
    const w = await seedWorld();
    const parent = await seedPage(db().orm, { workspaceId: w.workspaceId, teamId: w.teamId, createdBy: w.owner.id });
    const child = await seedPage(db().orm, {
      workspaceId: w.workspaceId,
      teamId: w.teamId,
      createdBy: w.owner.id,
      parentPageId: parent,
    });
    const { owner, member } = await connectBoth(w, child);

    await moveToPrivateTeam(w, [parent, child]);
    await h.collab.recheckPageConnections([child]);

    expect(await member.socketClosed).toBe(4403);
    await h.barrier(owner);
  });
});

describe("revalidation tick without any hook firing", () => {
  it("is re-armed after every pass, 60 s plus or minus 10 s jitter apart", async () => {
    await ticker.fire();
    await ticker.fire();
    expect(ticker.delays.length).toBeGreaterThanOrEqual(3);
    for (const ms of ticker.delays) expect(ms).toBeGreaterThanOrEqual(50_000);
    for (const ms of ticker.delays) expect(ms).toBeLessThanOrEqual(70_000);
  });

  it("closes a socket whose session expired", async () => {
    const w = await seedWorld();
    const { owner, member, memberCookie } = await connectBoth(w);
    h.auth.expire(await h.sessionIdOf(memberCookie));
    await ticker.fire();
    expect(await member.socketClosed).toBe(4401);
    await h.barrier(owner);
  });

  it("closes a connection whose user was removed from the workspace", async () => {
    const w = await seedWorld();
    const { owner, member } = await connectBoth(w);
    const pool = db().pool;
    await pool.query("DELETE FROM team_members WHERE workspace_id = $1 AND user_id = $2", [w.workspaceId, w.member.id]);
    await pool.query("DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2", [w.workspaceId, w.member.id]);
    await ticker.fire();
    expect(await member.socketClosed).toBe(4403);
    await h.barrier(owner);
  });

  it("closes a connection whose page moved into a private team the user is not in", async () => {
    const w = await seedWorld();
    const { owner, member } = await connectBoth(w);
    await moveToPrivateTeam(w, [w.pageId]);
    await ticker.fire();
    expect(await member.socketClosed).toBe(4403);
    await h.barrier(owner);
  });

  it("closes the connection when the page was deleted", async () => {
    const w = await seedWorld();
    const { owner, member } = await connectBoth(w);
    await db().pool.query("DELETE FROM page_docs WHERE page_id = $1", [w.pageId]);
    await db().orm.delete(pages).where(eq(pages.id, w.pageId));
    await ticker.fire();
    expect(await member.socketClosed).toBe(4403);
    expect(await owner.socketClosed).toBe(4403);
  });

  it("keeps connections open when nothing changed", async () => {
    const w = await seedWorld();
    const { owner, member } = await connectBoth(w);
    await ticker.fire();
    await h.barrier(owner);
    await h.barrier(member);
  });
});
