import type { CSSProperties } from "react";

/** The row's nesting level, which TreeNode.css turns into its indent. */
export function depthStyle(depth = 0): CSSProperties {
  const style: CSSProperties & { "--sb-depth": number } = { "--sb-depth": depth };
  return style;
}
