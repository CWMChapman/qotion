import { describe, expect, it } from "vitest";
import { CollectionId, type PageSummary } from "@tn/core/contracts";
import { rowCollectionOf } from "./rowCollection.ts";

const COLLECTION = CollectionId.parse("01950000-0000-7000-8000-000000000040");

type Case = { name: string; page: Pick<PageSummary, "parentType" | "collectionId">; want: CollectionId | null };

const cases: Case[] = [
  { name: "team page has no collection", page: { parentType: "team", collectionId: null }, want: null },
  { name: "child page has no collection", page: { parentType: "page", collectionId: null }, want: null },
  { name: "row page returns its collection", page: { parentType: "collection", collectionId: COLLECTION }, want: COLLECTION },
  { name: "collection parent without id yields null", page: { parentType: "collection", collectionId: null }, want: null },
];

describe("rowCollectionOf", () => {
  it.each(cases)("$name", ({ page, want }) => {
    expect(rowCollectionOf(page)).toEqual(want);
  });
});
