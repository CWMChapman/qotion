import type { DocBlock } from "@tn/core/contracts";
import type { ServerPartialBlock } from "../blocks/convert.ts";

/** A contract block as the server's editor takes it. */
export function toServerBlock(block: DocBlock): ServerPartialBlock {
  const children = block.children.map(toServerBlock);
  if (block.type === "divider") return { id: block.id, type: "divider", children };
  if (block.type === "table") return { id: block.id, type: "table", content: block.content, children };
  if (block.type === "image") return { id: block.id, type: "image", props: block.props, children };
  if (block.type === "file") return { id: block.id, type: "file", props: block.props, children };
  if (block.type === "databaseView") return { id: block.id, type: "databaseView", props: block.props, children };
  if (block.type === "codeBlock") {
    return { id: block.id, type: "codeBlock", props: block.props, content: block.content.map((t) => t.text), children };
  }
  if (block.type === "callout") {
    return { id: block.id, type: "callout", props: block.props, content: block.content, children };
  }
  if (block.type === "heading") {
    return { id: block.id, type: "heading", props: block.props, content: block.content, children };
  }
  if (block.type === "checkListItem") {
    return { id: block.id, type: "checkListItem", props: block.props, content: block.content, children };
  }
  return { id: block.id, type: block.type, props: block.props, content: block.content, children };
}
