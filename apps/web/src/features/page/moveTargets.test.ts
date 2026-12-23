import { describe, expect, it } from "vitest";
import type { PageId, PageSummary, PageTree, TeamId } from "@tn/core/contracts";
import { originOf } from "./actions.ts";
import { appendTarget, moveEntries } from "./moveTargets.ts";

const page = (id: string, title: string, at: { under?: string; position: string }): PageSummary => {
  const parentPageId = at.under ?? null;
  const parentType = parentPageId === null ? "team" : "page";
  return { id, title, parentPageId, parentType, position: at.position, teamId: "t", trashedAt: null } as PageSummary;
};

const tree = {
  teams: [{ id: "t", name: "General", visibility: "open", kind: "team" }],
  pages: [
    page("b", "B", { position: "a1" }),
    page("a", "A", { position: "a0" }),
    page("a-dup", "Dup", { under: "a", position: "a0" }),
    page("b-dup", "Dup", { under: "b", position: "a0" }),
    page("db", "Tasks", { position: "a2" }),
    page("moving", "Moving", { position: "a3" }),
  ],
} as unknown as PageTree;

describe("move targets", () => {
  it("lists the tree in order with parent paths, without the moving page or databases", () => {
    const entries = moveEntries(tree, { movingId: "moving" as PageId, databaseIds: { db: true }, query: "" });
    expect(entries.map((e) => (e.kind === "team" ? e.team.name : `${e.path} > ${e.title}`))).toEqual([
      "General",
      "General > A",
      "General / A > Dup",
      "General > B",
      "General / B > Dup",
    ]);
  });

  it("blocks mode lists pages only: no teams, not the current page, no databases, subpages kept", () => {
    const entries = moveEntries(tree, { movingId: "a" as PageId, databaseIds: { db: true }, query: "", mode: "blocks" });
    expect(entries.map((e) => (e.kind === "team" ? e.team.name : `${e.path} > ${e.title}`))).toEqual([
      "General / A > Dup",
      "General > B",
      "General / B > Dup",
      "General > Moving",
    ]);
  });

  it("drops pages the live tree no longer has", () => {
    const live = { a: true, "a-dup": true };
    const entries = moveEntries(tree, { movingId: "moving" as PageId, databaseIds: {}, query: "", live });
    expect(entries.map((e) => (e.kind === "team" ? e.team.name : e.title))).toEqual(["General", "A", "Dup"]);
  });

  it("appends after the last live child of the destination and names it", () => {
    const root = { teamId: "t" as TeamId, parentPageId: null, afterId: null };
    expect(appendTarget(tree, root, "moving" as PageId)).toEqual({ target: { ...root, afterId: "db" }, name: "General" });
    const underA = { ...root, parentPageId: "a" as PageId };
    expect(appendTarget(tree, underA, "moving" as PageId)).toEqual({ target: { ...underA, afterId: "a-dup" }, name: "A" });
  });

  it("remembers the parent and previous sibling to move back to", () => {
    expect(originOf(tree, "b" as PageId)).toEqual({ teamId: "t", parentPageId: null, afterId: "a" });
    expect(originOf(tree, "a-dup" as PageId)).toEqual({ teamId: "t", parentPageId: "a", afterId: null });
  });

  it("skips a trashed sibling when remembering where to move back to", () => {
    const pages = tree.pages.map((p) => (p.id === "b" ? { ...p, trashedAt: "2026-01-01T00:00:00.000Z" } : p));
    expect(originOf({ ...tree, pages }, "db" as PageId)).toEqual({ teamId: "t", parentPageId: null, afterId: "a" });
  });
});
