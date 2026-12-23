import { NotificationList } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startCommentsApp, uniq, type CommentsApp, type Person, type World } from "../../../../test/harness/comments-app.ts";
import { seedTeam, seedTeamMember } from "../../workspaces/test-helpers.ts";

// Team join requests and access changes reach the inbox through the real routes, queue and fan-out.

let h: CommentsApp;

beforeAll(async () => {
  h = await startCommentsApp();
});

afterAll(async () => {
  await h.close();
});

async function inbox(w: World, who: Person) {
  await h.runNotifyJobs();
  const res = await h.as(who).get(`/api/v1/notifications?workspaceId=${w.workspaceId}`);
  expect(res.status).toBe(200);
  return NotificationList.parse(res.data);
}

describe("team join and access notifications", () => {
  it("tells owners about a request and the member about approval, role changes and adds", async () => {
    const w = await h.seedWorld();
    const name = `Design-${uniq()}`;
    const teamId = await seedTeam(h.db, { workspaceId: w.workspaceId, name, visibility: "closed" });
    await seedTeamMember(h.db, { workspaceId: w.workspaceId, teamId, userId: w.owner.id, role: "owner" });
    const base = `/api/v1/workspaces/${w.workspaceId}/teams/${teamId}`;

    expect((await h.as(w.member).post(`${base}/join`, {})).data).toEqual({ status: "requested" });
    const asked = await inbox(w, w.owner);
    expect(asked.unreadCount).toBe(1);
    expect(asked.items[0]).toMatchObject({ type: "team_join_request", page: null, team: { id: teamId, name }, actor: { id: w.member.id } });
    expect(h.mailer.sent(w.owner.email).map((m) => m.subject)).toEqual([`Bob asked to join ${name}`]);
    expect((await inbox(w, w.member)).items).toEqual([]);

    expect((await h.as(w.owner).post(`${base}/requests/${w.member.id}/approve`, {})).status).toBeLessThan(300);
    const approved = await inbox(w, w.member);
    expect(approved.items.map((i) => i.type)).toEqual(["team_join_approved"]);
    expect(h.mailer.sent(w.member.email)).toEqual([]);

    expect((await h.as(w.owner).patch(`${base}/members/${w.member.id}`, { role: "owner" })).status).toBe(200);
    const promoted = await inbox(w, w.member);
    expect(promoted.items[0]).toMatchObject({ type: "role_changed", team: { role: "owner" } });

    // Leaving the team hides what was said about it.
    expect((await h.as(w.owner).del(`${base}/members/${w.member.id}`)).status).toBeLessThan(300);
    expect(await inbox(w, w.member)).toMatchObject({ items: [], unreadCount: 0 });

    expect((await h.as(w.owner).post(`${base}/members`, { userId: w.member.id, role: "member" })).status).toBeLessThan(300);
    const added = await inbox(w, w.member);
    // The notices of the earlier membership do not come back.
    expect(added.items.map((i) => i.type)).toEqual(["team_added"]);
    // The owner's one item was the request, which is answered; their own actions never reach them.
    expect((await inbox(w, w.owner)).items).toEqual([]);
  });

  it("notifies once per pending request, and drops it once answered", async () => {
    const w = await h.seedWorld();
    const teamId = await seedTeam(h.db, { workspaceId: w.workspaceId, name: `Ops-${uniq()}`, visibility: "closed" });
    await seedTeamMember(h.db, { workspaceId: w.workspaceId, teamId, userId: w.owner.id, role: "owner" });
    const base = `/api/v1/workspaces/${w.workspaceId}/teams/${teamId}`;
    const sentBefore = h.mailer.sent(w.owner.email).length;

    await h.as(w.member).post(`${base}/join`, {});
    await inbox(w, w.owner);
    await h.as(w.member).post(`${base}/join`, {});
    expect((await inbox(w, w.owner)).items).toHaveLength(1);
    expect(h.mailer.sent(w.owner.email)).toHaveLength(sentBefore + 1);

    expect((await h.as(w.owner).post(`${base}/requests/${w.member.id}/deny`, {})).status).toBeLessThan(300);
    expect(await inbox(w, w.owner)).toMatchObject({ items: [], unreadCount: 0 });

    // Asking again after a deny is a new request: one new item, and the old one stays hidden.
    await h.as(w.member).post(`${base}/join`, {});
    expect((await inbox(w, w.owner)).items).toHaveLength(1);
    expect(h.mailer.sent(w.owner.email)).toHaveLength(sentBefore + 2);
  });
});
