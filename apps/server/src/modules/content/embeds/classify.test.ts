import { describe, expect, it } from "vitest";
import { CollectionId, PageId, TeamId, ViewId } from "@tn/core/contracts";
import { classify, type EmbedClassification, type HostPageFacts, type PointerFacts } from "./classify.ts";
import type { EmbedPointer } from "./pointers.ts";

const HOST_PAGE = PageId.parse("01950000-0000-7000-8000-000000000001");
const OTHER_PAGE = PageId.parse("01950000-0000-7000-8000-000000000002");
const HOST_TEAM = TeamId.parse("01950000-0000-7000-8000-000000000010");
const OTHER_TEAM = TeamId.parse("01950000-0000-7000-8000-000000000011");
const COL_ID = CollectionId.parse("01950000-0000-7000-8000-000000000020");
const OTHER_COL_ID = CollectionId.parse("01950000-0000-7000-8000-000000000021");
const VIEW_ID = ViewId.parse("01950000-0000-7000-8000-000000000030");

const hostPage: HostPageFacts = { id: HOST_PAGE, teamId: HOST_TEAM };
const pointer: EmbedPointer = { collectionId: COL_ID, viewId: VIEW_ID };

const baseFacts: PointerFacts = {
  viewId: VIEW_ID,
  viewCollectionId: COL_ID,
  hostPageId: null,
  isInline: false,
  dbPageParentPageId: null,
  dbPageTeamId: HOST_TEAM,
  dbPageTeamVisibility: "private",
};

describe("embeds/classify", () => {
  const cases: Array<{ name: string; facts: PointerFacts | null | undefined; expected: EmbedClassification }> = [
    {
      name: "owned inline DB whose parent is host page",
      facts: { ...baseFacts, isInline: true, dbPageParentPageId: HOST_PAGE },
      expected: "owned",
    },
    {
      name: "owned linked view hosted on host page",
      facts: { ...baseFacts, hostPageId: HOST_PAGE, dbPageTeamId: OTHER_TEAM, dbPageTeamVisibility: "private" },
      expected: "owned",
    },
    {
      name: "reference full-page DB in same team (private)",
      facts: { ...baseFacts, dbPageTeamId: HOST_TEAM, dbPageTeamVisibility: "private" },
      expected: "reference",
    },
    {
      name: "reference full-page DB in another open team",
      facts: { ...baseFacts, dbPageTeamId: OTHER_TEAM, dbPageTeamVisibility: "open" },
      expected: "reference",
    },
    {
      name: "skip private-team full-page DB from another team",
      facts: { ...baseFacts, dbPageTeamId: OTHER_TEAM, dbPageTeamVisibility: "private" },
      expected: "skip",
    },
    {
      name: "skip closed-team full-page DB from another team",
      facts: { ...baseFacts, dbPageTeamId: OTHER_TEAM, dbPageTeamVisibility: "closed" },
      expected: "skip",
    },
    {
      name: "skip inline DB whose parent is another page",
      facts: { ...baseFacts, isInline: true, dbPageParentPageId: OTHER_PAGE },
      expected: "skip",
    },
    {
      name: "skip linked view hosted on another page",
      facts: { ...baseFacts, hostPageId: OTHER_PAGE },
      expected: "skip",
    },
    {
      name: "skip when view belongs to a different collection",
      facts: { ...baseFacts, viewCollectionId: OTHER_COL_ID },
      expected: "skip",
    },
    {
      name: "skip foreign/missing facts",
      facts: null,
      expected: "skip",
    },
  ];

  it.each(cases)("$name -> $expected", ({ facts, expected }) => {
    expect(classify(pointer, facts, hostPage)).toBe(expected);
  });
});
