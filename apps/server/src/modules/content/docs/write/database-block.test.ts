import { describe, expect, it } from "vitest";
import { blocksToYDoc, yDocToBlocks, type ServerPartialBlock } from "../blocks/convert.ts";
import { insertDatabaseBlock, type DatabaseBlockAt } from "./database-block.ts";

const [A, B, DB, VIEW, NEW] = ["01", "02", "03", "04", "05"].map((n) => `01890000-0000-7000-8000-0000000000${n}`) as [
  string, string, string, string, string,
];

const paragraph = (id: string): ServerPartialBlock => ({ id, type: "paragraph", content: "x" });

function restored(at: Partial<DatabaseBlockAt>): string[] {
  const doc = blocksToYDoc([paragraph(A), paragraph(B)]);
  const where = { databaseId: DB, viewId: VIEW, afterBlockId: null, parentBlockId: null, ...at };
  expect(insertDatabaseBlock(doc, where, () => NEW)).toBe(true);
  // A second call finds the database and adds nothing.
  expect(insertDatabaseBlock(doc, where, () => B)).toBe(false);
  return (yDocToBlocks(doc) as Array<{ id: string }>).map((b) => b.id);
}

describe("insertDatabaseBlock", () => {
  it("goes after its old neighbour, or first, or at the end when the place is unknown", () => {
    expect(restored({ afterBlockId: A })).toEqual([A, NEW, B]);
    expect(restored({ afterBlockId: undefined })).toEqual([A, B, NEW]);
    expect(restored({})).toEqual([NEW, A, B]);
    expect(restored({ afterBlockId: DB })).toEqual([A, B, NEW]);
    expect(restored({ parentBlockId: DB })).toEqual([A, B, NEW]);
  });
});
