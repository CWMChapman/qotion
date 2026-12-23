import { describe, expect, it } from "vitest";
import { DOC_LIMITS, checkDocLimits, type BlockTree } from "./limits.ts";

function chain(depth: number): BlockTree[] {
  let node: BlockTree = { children: [] };
  for (let level = 1; level < depth; level++) node = { children: [node] };
  return [node];
}

function flat(count: number): BlockTree[] {
  return Array.from({ length: count }, () => ({ children: [] }));
}

describe("checkDocLimits", () => {
  it.each<[string, BlockTree[], string]>([
    ["empty doc", [], "ok"],
    ["a block without children", [{}], "ok"],
    ["depth 50 (the limit)", chain(DOC_LIMITS.maxDepth), "ok"],
    ["depth 51", chain(DOC_LIMITS.maxDepth + 1), "too-deep"],
    ["depth 10,000 does not overflow the stack", chain(10_000), "too-deep"],
    ["20,000 blocks (the limit)", flat(DOC_LIMITS.maxBlocks), "ok"],
    ["20,001 blocks", flat(DOC_LIMITS.maxBlocks + 1), "too-many"],
  ])("%s -> %s", (_name, blocks, expected) => {
    expect(checkDocLimits(blocks)).toBe(expected);
  });
});
