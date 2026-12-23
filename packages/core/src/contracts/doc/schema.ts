// Page body (Yjs) schema (v2 adds the `pageMention` inline, v3 merges root block groups, v4 adds the `callout` block, v5 the `dateMention` inline). Block type and prop names are permanent (team-notes-coding §5); additions bump
// DOC_SCHEMA_VERSION only when an old reader would misrender them.
export const DOC_SCHEMA_VERSION = 5;

// Name of the Y.XmlFragment that holds the BlockNote document inside a page's Y.Doc.
export const DOC_FRAGMENT = "document-store";

export const BLOCK_TYPES = [
  "paragraph",
  "heading",
  "quote",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
  "codeBlock",
  "divider",
  "table",
  "image",
  "file",
  "databaseView",
  "callout",
] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];
