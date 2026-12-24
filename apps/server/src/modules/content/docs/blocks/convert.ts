import type { Block, InlineContent, PartialBlock } from "@blocknote/core";
import { ServerBlockNoteEditor } from "@blocknote/server-util";
import { DOC_FRAGMENT } from "@tn/core/contracts";
import type * as Y from "yjs";
import { serverDocSchema, serverDocument } from "./schema.ts";

export type ServerBlockSchema = typeof serverDocSchema.blockSchema;
export type ServerInlineSchema = typeof serverDocSchema.inlineContentSchema;
export type ServerStyleSchema = typeof serverDocSchema.styleSchema;

export type ServerBlock = Block<ServerBlockSchema, ServerInlineSchema, ServerStyleSchema>;
export type ServerInlineContent = InlineContent<ServerInlineSchema, ServerStyleSchema>[];
export type ServerPartialBlock = PartialBlock<ServerBlockSchema, ServerInlineSchema, ServerStyleSchema>;

let cachedEditor: ServerBlockNoteEditor<ServerBlockSchema, ServerInlineSchema, ServerStyleSchema> | undefined;

export function getServerDocEditor(): ServerBlockNoteEditor<
  ServerBlockSchema,
  ServerInlineSchema,
  ServerStyleSchema
> {
  if (!cachedEditor) {
    cachedEditor = ServerBlockNoteEditor.create({ schema: serverDocSchema }, serverDocument);
  }
  return cachedEditor;
}

export function blocksToYDoc(blocks: ServerPartialBlock[]): Y.Doc {
  return getServerDocEditor().blocksToYDoc(blocks, DOC_FRAGMENT);
}

export function yDocToBlocks(doc: Y.Doc): ServerBlock[] {
  return getServerDocEditor().yDocToBlocks(doc, DOC_FRAGMENT);
}
