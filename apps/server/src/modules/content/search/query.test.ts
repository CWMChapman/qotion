import { afterAll, describe, expect, it } from "vitest";
import { and, eq, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { PageId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { seedPage, seedPageDoc } from "../../../../test/harness/content.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { searchPages } from "../../../../test/harness/search.ts";
import { seedCollection, seedRows } from "../../../../test/harness/seed-database.ts";
import { scopedRead } from "../../../db/scoped.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { seedTeam, seedTeamMember, seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
import { pages } from "../pages/tables.ts";
import { createTestPages } from "../pages/test-helpers.ts";
import type { SearchDb, SearchParams } from "./public.ts";

const baseParams = (
  ws: { workspaceId: SearchParams["workspaceId"]; teamId: SearchParams["teamIds"][number] },
  q: string,
  overrides: Partial<SearchParams> = {},
): SearchParams => ({
  workspaceId: ws.workspaceId,
  teamIds: [ws.teamId],
  q,
  titleOnly: false,
  kind: "all",
  scope: "live",
  sort: "relevance",
  limit: 20,
  offset: 0,
  ...overrides,
});

describe("searchPages", () => {
  afterAll(async () => {
    await closeTestDb();
  });

  it("ranks title match above body match and breaks ties by recent body edit", async () => {
    const db = getTestDb();
    const ws = await seedWorkspace(db);

    const bodyOnly = await seedPage(db.orm, {
      workspaceId: ws.workspaceId,
      teamId: ws.teamId,
      createdBy: ws.userId,
      title: "Quarterly Notes",
    });
    await seedPageDoc(db.orm, { pageId: bodyOnly, bodyText: "We should review the roadmap soon." });

    const titleMatch = await seedPage(db.orm, {
      workspaceId: ws.workspaceId,
      teamId: ws.teamId,
      createdBy: ws.userId,
      title: "Roadmap",
    });
    await seedPageDoc(db.orm, { pageId: titleMatch, bodyText: "General planning." });

    const res = await searchPages(db, baseParams(ws, "roadmap"));
    expect(res.hits.map((h) => h.pageId)).toEqual([titleMatch, bodyOnly]);
    expect(res.hasMore).toBe(false);

    // Recent body edit (only page_docs.updated_at newer) breaks tie and sorts first under sort=edited.
    const newerBodyAt = new Date(FIXED_NOW.getTime() + 60_000);
    const secondTitleMatch = await seedPage(db.orm, {
      workspaceId: ws.workspaceId,
      teamId: ws.teamId,
      createdBy: ws.userId,
      title: "Roadmap",
    });
    await seedPageDoc(db.orm, { pageId: secondTitleMatch, bodyText: "Updated body.", updatedAt: newerBodyAt });

    const tieBroken = await searchPages(db, baseParams(ws, "roadmap"));
    expect(tieBroken.hits.map((h) => h.pageId)).toEqual([secondTitleMatch, titleMatch, bodyOnly]);
    expect(tieBroken.hits[0]?.updatedAt.toISOString()).toBe(newerBodyAt.toISOString());

    const byEdited = await searchPages(db, baseParams(ws, "roadmap", { sort: "edited" }));
    expect(byEdited.hits[0]?.pageId).toBe(secondTitleMatch);
  });

  it("lists the pages edited last for a blank query sorted by edit time", async () => {
    const db = getTestDb();
    const ws = await seedWorkspace(db);
    const seed = async (title: string, at: Date) => {
      const id = await seedPage(db.orm, { workspaceId: ws.workspaceId, teamId: ws.teamId, createdBy: ws.userId, title });
      await seedPageDoc(db.orm, { pageId: id, bodyText: "text", updatedAt: at });
      return id;
    };
    const older = await seed("Older", new Date(FIXED_NOW.getTime() + 60_000));
    const newer = await seed("Newer", new Date(FIXED_NOW.getTime() + 120_000));

    const res = await searchPages(db, baseParams(ws, "", { sort: "edited" }));
    expect(res.hits.map((h) => h.pageId)).toEqual([newer, older]);
    expect(res.hits[0]?.snippet).toBeNull();
    expect((await searchPages(db, baseParams(ws, ""))).hits).toEqual([]);
  });

  it("supports prefix matching on titles, excludes private teams, and separates live vs trash", async () => {
    const db = getTestDb();
    const ws = await seedWorkspace(db);
    const privateTeam = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Secret", visibility: "private" });

    const launchPage = await seedPage(db.orm, {
      workspaceId: ws.workspaceId,
      teamId: ws.teamId,
      createdBy: ws.userId,
      title: "Launch Checklist",
    });
    const secretPage = await seedPage(db.orm, {
      workspaceId: ws.workspaceId,
      teamId: privateTeam,
      createdBy: ws.userId,
      title: "Launch Secret",
    });
    const trashedPage = await seedPage(db.orm, {
      workspaceId: ws.workspaceId,
      teamId: ws.teamId,
      createdBy: ws.userId,
      title: "Launch Old",
      trashedAt: FIXED_NOW,
    });

    const live = await searchPages(db, baseParams(ws, "laun"));
    expect(live.hits.map((h) => h.pageId)).toEqual([launchPage]);

    // Even if caller passes teamId of a private team not in teamIds, it is excluded.
    const forgedTeam = await searchPages(db, baseParams(ws, "laun", { teamId: privateTeam }));
    expect(forgedTeam.hits).toEqual([]);

    // With private team visible, secretPage is included.
    const withPrivate = await searchPages(db, baseParams(ws, "laun", { teamIds: [ws.teamId, privateTeam] }));
    expect(withPrivate.hits.map((h) => h.pageId).sort()).toEqual([launchPage, secretPage].sort());

    const trash = await searchPages(db, baseParams(ws, "laun", { scope: "trash" }));
    expect(trash.hits.map((h) => h.pageId)).toEqual([trashedPage]);
  });

  it("narrows by titleOnly, teamId, createdBy, editedFrom/editedTo, kind, and paginates with parentTitle", async () => {
    const db = getTestDb();
    const ws = await seedWorkspace(db);
    const otherTeam = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Design", visibility: "open" });
    const otherUser = await seedUser(db, { email: "designer@example.test", name: "Designer" });
    const visibleTeams = [ws.teamId, otherTeam];

    const parent = await seedPage(db.orm, {
      workspaceId: ws.workspaceId,
      teamId: ws.teamId,
      createdBy: ws.userId,
      title: "Parent Hub",
    });
    const child = await seedPage(db.orm, {
      workspaceId: ws.workspaceId,
      teamId: ws.teamId,
      createdBy: ws.userId,
      parentPageId: parent,
      title: "Alpha Spec",
    });
    const bodyMatch = await seedPage(db.orm, {
      workspaceId: ws.workspaceId,
      teamId: otherTeam,
      createdBy: otherUser.id,
      title: "Mockups",
    });
    const later = new Date(FIXED_NOW.getTime() + 120_000);
    await seedPageDoc(db.orm, { pageId: bodyMatch, bodyText: "Alpha design tokens", updatedAt: later });

    const s = scopedRead(db.orm, ws.workspaceId);
    const col = await seedCollection(s, { teamId: ws.teamId, createdBy: ws.userId, title: "Tasks" });
    const [seededRowId] = await seedRows(s, col.collection, [{ [col.titleId]: "Alpha Row" }]);
    if (seededRowId === undefined) throw new Error("expected seeded row");
    const rowPage = PageId.parse(seededRowId);

    const titleOnly = await searchPages(db, baseParams(ws, "alpha", { teamIds: visibleTeams, titleOnly: true }));
    expect(titleOnly.hits.map((h) => h.pageId).sort()).toEqual([child, rowPage].sort());
    expect(titleOnly.hits.every((h) => h.snippet === null)).toBe(true);

    const byTeam = await searchPages(db, baseParams(ws, "alpha", { teamIds: visibleTeams, teamId: otherTeam }));
    expect(byTeam.hits.map((h) => h.pageId)).toEqual([bodyMatch]);

    const byCreator = await searchPages(db, baseParams(ws, "alpha", { teamIds: visibleTeams, createdBy: otherUser.id }));
    expect(byCreator.hits.map((h) => h.pageId)).toEqual([bodyMatch]);

    const byEditedFrom = await searchPages(
      db,
      baseParams(ws, "alpha", { teamIds: visibleTeams, editedFrom: new Date(FIXED_NOW.getTime() + 60_000) }),
    );
    expect(byEditedFrom.hits.map((h) => h.pageId)).toEqual([bodyMatch]);

    const byEditedTo = await searchPages(
      db,
      baseParams(ws, "alpha", { teamIds: visibleTeams, editedTo: FIXED_NOW }),
    );
    expect(byEditedTo.hits.map((h) => h.pageId).sort()).toEqual([child, rowPage].sort());

    const onlyRows = await searchPages(db, baseParams(ws, "alpha", { teamIds: visibleTeams, kind: "row" }));
    expect(onlyRows.hits.map((h) => h.pageId)).toEqual([rowPage]);
    expect(onlyRows.hits[0]?.kind).toBe("row");

    const onlyPages = await searchPages(db, baseParams(ws, "alpha", { teamIds: visibleTeams, kind: "page" }));
    expect(onlyPages.hits.map((h) => h.pageId).sort()).toEqual([child, bodyMatch].sort());

    const childHit = onlyPages.hits.find((h) => h.pageId === child);
    expect(childHit?.parentTitle).toBe("Parent Hub");

    // Pagination
    const page1 = await searchPages(db, baseParams(ws, "alpha", { teamIds: visibleTeams, limit: 2, offset: 0 }));
    expect(page1.hits).toHaveLength(2);
    expect(page1.hasMore).toBe(true);
    const page2 = await searchPages(db, baseParams(ws, "alpha", { teamIds: visibleTeams, limit: 2, offset: 2 }));
    expect(page2.hits).toHaveLength(1);
    expect(page2.hasMore).toBe(false);

    // Empty teamIds or blank q returns empty
    expect(await searchPages(db, baseParams(ws, "alpha", { teamIds: [] }))).toEqual({ hits: [], hasMore: false });
    expect(await searchPages(db, baseParams(ws, "   ", { teamIds: visibleTeams }))).toEqual({ hits: [], hasMore: false });
  });

  it("gives a row hit its database title as parentTitle", async () => {
    const db = getTestDb();
    const ws = await seedWorkspace(db);
    const s = scopedRead(db.orm, ws.workspaceId);
    const col = await seedCollection(s, { teamId: ws.teamId, createdBy: ws.userId, title: "Event Planner" });
    const [rowId] = await seedRows(s, col.collection, [{ [col.titleId]: "Launch teaser" }]);

    const res = await searchPages(db, baseParams(ws, "teaser"));
    expect(res.hits.map((h) => h.pageId)).toEqual([rowId]);
    expect(res.hits[0]).toMatchObject({ kind: "row", parentTitle: "Event Planner" });
  });

  it("emits raw-text sentinel snippets and caps ts_headline input at 10,000 chars", async () => {
    const db = getTestDb();
    const ws = await seedWorkspace(db);

    const xssPage = await seedPage(db.orm, {
      workspaceId: ws.workspaceId,
      teamId: ws.teamId,
      createdBy: ws.userId,
      title: "Security Note",
    });
    await seedPageDoc(db.orm, { pageId: xssPage, bodyText: "Payload: <script>alert(1)</script> end." });

    const xssRes = await searchPages(db, baseParams(ws, "payload"));
    expect(xssRes.hits).toHaveLength(1);
    const snippet = xssRes.hits[0]?.snippet ?? "";
    expect(snippet).toContain("\uE000Payload\uE001");
    expect(snippet).not.toContain("<b>");

    // Term appearing only after 10,000 chars still matches body_tsv, but ts_headline scans only <= 10,000 chars.
    const longPage = await seedPage(db.orm, {
      workspaceId: ws.workspaceId,
      teamId: ws.teamId,
      createdBy: ws.userId,
      title: "Long Document",
    });
    const filler = "lorem ".repeat(1_800); // > 10,000 chars
    await seedPageDoc(db.orm, { pageId: longPage, bodyText: `${filler} needleword` });

    const longRes = await searchPages(db, baseParams(ws, "needleword"));
    expect(longRes.hits).toHaveLength(1);
    expect(longRes.hits[0]?.pageId).toBe(longPage);
    expect(longRes.hits[0]?.snippet).not.toContain("needleword");
    expect(longRes.hits[0]?.snippet).not.toContain("\uE000");
  });

  it("finds rows by search_props with sentinel snippet, ranks below body, and filters by kind", async () => {
    const db = getTestDb();
    const ws = await seedWorkspace(db);
    const s = scopedRead(db.orm, ws.workspaceId);

    const col = await seedCollection(s, {
      teamId: ws.teamId,
      createdBy: ws.userId,
      title: "Launch Channels",
      properties: [{ name: "Category", type: "select" }],
    });
    const [seededRowId] = await seedRows(s, col.collection, [{ [col.titleId]: "Campaign Launch" }]);
    if (seededRowId === undefined) throw new Error("expected seeded row");
    const rowPage = PageId.parse(seededRowId);
    await db.orm
      .update(pages)
      .set({ searchPropsText: "Meetup" })
      .where(and(eq(pages.workspaceId, ws.workspaceId), eq(pages.id, rowPage)));

    const rowOnly = await searchPages(db, baseParams(ws, "meetup", { kind: "row" }));
    expect(rowOnly.hits.map((h) => h.pageId)).toEqual([rowPage]);
    expect(rowOnly.hits[0]?.kind).toBe("row");
    expect(rowOnly.hits[0]?.snippet).toContain("\uE000Meetup\uE001");

    const pageOnly = await searchPages(db, baseParams(ws, "meetup", { kind: "page" }));
    expect(pageOnly.hits).toEqual([]);

    // Body match ranks above search_props match when titles do not match and timestamps are equal.
    const bodyPage = await seedPage(db.orm, {
      workspaceId: ws.workspaceId,
      teamId: ws.teamId,
      createdBy: ws.userId,
      title: "Programs Notes",
    });
    await seedPageDoc(db.orm, { pageId: bodyPage, bodyText: "Meetup campaign brief." });

    const combined = await searchPages(db, baseParams(ws, "meetup"));
    expect(combined.hits.map((h) => h.pageId)).toEqual([bodyPage, rowPage]);
  });

  it("enforces private-team, trashed-DB, and DB-move visibility on row search", async () => {
    const db = getTestDb();
    const ws = await seedWorkspace(db);
    const { service } = createTestPages(db);
    const privateTeam = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Secret", visibility: "private" });
    await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: privateTeam, userId: ws.userId, role: "owner" });
    const ctxFor = (clientMutationId: string) =>
      userCtx({ userId: ws.userId, workspaceId: ws.workspaceId, now: FIXED_NOW, clientMutationId });
    const s = scopedRead(db.orm, ws.workspaceId);

    const privateCol = await seedCollection(s, { teamId: privateTeam, createdBy: ws.userId, title: "Private DB" });
    const [privRowId] = await seedRows(s, privateCol.collection, [{ [privateCol.titleId]: "Secret Row" }]);
    if (privRowId === undefined) throw new Error("expected private row");
    const privRowPage = PageId.parse(privRowId);
    await db.orm
      .update(pages)
      .set({ searchPropsText: "Confidential" })
      .where(and(eq(pages.workspaceId, ws.workspaceId), eq(pages.id, privRowPage)));

    expect((await searchPages(db, baseParams(ws, "confidential"))).hits).toEqual([]);
    expect((await searchPages(db, baseParams(ws, "confidential", { teamIds: [ws.teamId, privateTeam] }))).hits.map((h) => h.pageId)).toEqual([
      privRowPage,
    ]);

    // Trashed DB excludes its rows from live search.
    const trashCol = await seedCollection(s, { teamId: ws.teamId, createdBy: ws.userId, title: "Trash DB" });
    const [trashRowId] = await seedRows(s, trashCol.collection, [{ [trashCol.titleId]: "Doomed Row" }]);
    if (trashRowId === undefined) throw new Error("expected trash row");
    await db.orm
      .update(pages)
      .set({ searchPropsText: "TrashedProp" })
      .where(and(eq(pages.workspaceId, ws.workspaceId), eq(pages.id, PageId.parse(trashRowId))));
    await service.trash(ctxFor("search-trash-db"), { pageId: PageId.parse(trashCol.collection) });
    expect((await searchPages(db, baseParams(ws, "trashedprop"))).hits).toEqual([]);

    // Moving an open DB into a private team hides its rows from non-members.
    const movableCol = await seedCollection(s, { teamId: ws.teamId, createdBy: ws.userId, title: "Movable DB" });
    const [movRowId] = await seedRows(s, movableCol.collection, [{ [movableCol.titleId]: "Movable Row" }]);
    if (movRowId === undefined) throw new Error("expected movable row");
    const movRowPage = PageId.parse(movRowId);
    await db.orm
      .update(pages)
      .set({ searchPropsText: "MovableTarget" })
      .where(and(eq(pages.workspaceId, ws.workspaceId), eq(pages.id, movRowPage)));

    expect((await searchPages(db, baseParams(ws, "movabletarget"))).hits.map((h) => h.pageId)).toEqual([movRowPage]);
    await service.move(ctxFor("search-move-db"), {
      pageId: PageId.parse(movableCol.collection),
      teamId: privateTeam,
      parentPageId: null,
      afterId: null,
    });
    expect((await searchPages(db, baseParams(ws, "movabletarget"))).hits).toEqual([]);
    expect((await searchPages(db, baseParams(ws, "movabletarget", { teamIds: [ws.teamId, privateTeam] }))).hits.map((h) => h.pageId)).toEqual([
      movRowPage,
    ]);
  });

  it("finds CJK, emoji and infix text in titles, bodies and properties", async () => {
    const db = getTestDb();
    const ws = await seedWorkspace(db);
    const seed = async (title: string, bodyText: string, trashedAt?: Date) => {
      const id = await seedPage(db.orm, {
        workspaceId: ws.workspaceId,
        teamId: ws.teamId,
        createdBy: ws.userId,
        title,
        ...(trashedAt === undefined ? {} : { trashedAt }),
      });
      await seedPageDoc(db.orm, { pageId: id, bodyText });
      return id;
    };
    const find = async (q: string, overrides: Partial<SearchParams> = {}) =>
      (await searchPages(db, baseParams(ws, q, overrides))).hits;

    const meeting = await seed("会議メモ東京", "plain body");
    const body = await seed("Notes", `${"前".repeat(80)}これはテキストです 100%`);
    const rocket = await seed("Ship 🚀 it", "");

    expect((await find("東京")).map((h) => h.pageId)).toEqual([meeting]);
    expect((await find("🚀")).map((h) => h.pageId)).toEqual([rocket]);
    const [inBody] = await find("テキスト");
    expect(inBody?.pageId).toBe(body);
    expect(inBody?.snippet).toBe(`${"前".repeat(37)}これはテキストです 100%`);
    expect(await find("テキスト", { titleOnly: true })).toEqual([]);

    // A whole-run full-text hit outranks a substring-only hit.
    const exact = await seed("東京", "");
    expect((await find("東京")).map((h) => h.pageId)).toEqual([exact, meeting]);

    const oldMeeting = await seed("会議メモ東京", "", FIXED_NOW);
    const hebrew = await seed("שלום עולם", "", FIXED_NOW);
    const oldRocket = await seed("Old 🚀", "", FIXED_NOW);
    const trash = async (q: string) => (await find(q, { scope: "trash" })).map((h) => h.pageId);
    expect(await trash("東京")).toEqual([oldMeeting]);
    expect(await trash("ול")).toEqual([hebrew]);
    expect(await trash("🚀")).toEqual([oldRocket]);
    expect(await trash("_")).toEqual([]);

    // Single characters, joined emoji, and `_` / `%` matched literally.
    const family = await seed("👨‍👩‍👧 family", "", FIXED_NOW);
    const underscore = await seed("a_b", "", FIXED_NOW);
    await seed("axb", "", FIXED_NOW);
    expect(await trash("会")).toEqual([oldMeeting]);
    expect(await trash("👨‍👩‍👧")).toEqual([family]);
    expect(await trash("a_b")).toEqual([underscore]);
    expect(await trash("_")).toEqual([underscore]);
    expect(await trash("%")).toEqual([]);
  });

  it("adds no ILIKE to a live ASCII query", async () => {
    const ws = await seedWorkspace(getTestDb());
    const sent: string[] = [];
    const spy = {
      orm: {
        execute: async (query: SQL) => {
          sent.push(new PgDialect().sqlToQuery(query).sql);
          return { rows: [] };
        },
      },
    } as unknown as SearchDb;
    await searchPages(spy, baseParams(ws, "roadmap"));
    await searchPages(spy, baseParams(ws, "東京"));
    expect(sent.map((text) => text.includes("ILIKE"))).toEqual([false, true]);
  });
});
