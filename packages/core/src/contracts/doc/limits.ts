export const DOC_LIMITS = {
  maxDepth: 50,
  maxBlocks: 20_000,
  maxMarkdownBytes: 1_048_576,
  maxDocBytes: 8_388_608,
} as const;

export type DocLimitResult = "ok" | "too-deep" | "too-many";

/** Anything shaped like a block tree; used before blocks are validated, so `children` may be absent. */
export interface BlockTree {
  readonly children?: readonly BlockTree[] | undefined;
}

/** Depth (top level = 1) and total block count against DOC_LIMITS; iterative, so hostile depth cannot overflow the stack. */
export function checkDocLimits(blocks: readonly BlockTree[]): DocLimitResult {
  const stack: Array<{ node: BlockTree; depth: number }> = blocks.map((node) => ({ node, depth: 1 }));
  let count = 0;
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    count += 1;
    if (count > DOC_LIMITS.maxBlocks) return "too-many";
    if (item.depth > DOC_LIMITS.maxDepth) return "too-deep";
    for (const child of item.node.children ?? []) stack.push({ node: child, depth: item.depth + 1 });
  }
  return "ok";
}
