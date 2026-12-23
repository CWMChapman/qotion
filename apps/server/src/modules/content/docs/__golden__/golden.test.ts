import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { yDocToBlocks, type ServerPartialBlock } from "../blocks/convert.ts";
import { blocksToMarkdown } from "../markdown/convert.ts";

interface GoldenCase {
  update: string;
  blocks: ServerPartialBlock[];
  markdown: string;
}

const casesDir = join(dirname(fileURLToPath(import.meta.url)), "cases");
const caseFiles = readdirSync(casesDir)
  .filter((name) => name.endsWith(".json"))
  .sort();

describe("golden doc corpus", () => {
  it("contains all expected corpus cases", () => {
    expect(caseFiles).toEqual([
      "basic.json",
      "callout.json",
      "databaseView.json",
      "dateMention.json",
      "hostile-data-url.json",
      "hostile-deep-nesting.json",
      "hostile-foreign-http-image.json",
      "hostile-javascript-link.json",
      "hostile-raw-html.json",
      "image.json",
      "lists+checklist.json",
      "mention.json",
      "mergedRootGroups.json",
      "pageMention.json",
    ]);
  });

  it.each(caseFiles)("round-trips %s from Y.Doc update to blocks and Markdown", async (fileName) => {
    const raw = readFileSync(join(casesDir, fileName), "utf8");
    const golden = JSON.parse(raw) as GoldenCase;

    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(golden.update, "base64"));

    const actualBlocks = yDocToBlocks(doc);
    expect(actualBlocks).toEqual(golden.blocks);

    const actualMarkdown = await blocksToMarkdown(actualBlocks);
    expect(actualMarkdown).toBe(golden.markdown);
  });
});
