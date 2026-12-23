import {
  BlockNoteSchema,
  createExtension,
  createHeadingBlockSpec,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
} from "@blocknote/core";
import { blockKeys } from "./blockKeys.ts";
import { codeBlock } from "./blocks/code/codeBlock.ts";
import { blockRegistry } from "./blocks/index.ts";
import { DateMention } from "./inline/DateMention.tsx";
import { Mention } from "./inline/Mention.tsx";
import { PageMention } from "./inline/PageMention.tsx";
import { pastePageLink } from "./mentions/pastePageLink.ts";

// Doc schema v2 (core contracts BLOCK_TYPES): the BlockNote defaults minus audio/video, headings 1-3,
// plus the custom databaseView block and the mention, pageMention and dateMention inlines.
const {
  bulletListItem,
  checkListItem,
  divider,
  file,
  image,
  numberedListItem,
  paragraph,
  quote,
  table,
  toggleListItem,
} = defaultBlockSpecs;

// Notion's markdown shortcuts differ from BlockNote's: `> ` is a toggle list and `" ` a quote (BlockNote makes both
// a quote), and `---` must leave the caret in a paragraph below the divider, or the next keystrokes are lost.
const dividerShortcuts = createExtension({
  key: "divider-block-shortcuts",
  inputRules: [
    {
      find: /^---$/,
      replace({ editor }) {
        const { block, nextBlock } = editor.getTextCursorPosition();
        // The rule turns this block into the divider after we return; move the caret once that has happened.
        queueMicrotask(() => {
          const empty = nextBlock?.type === "paragraph" && Array.isArray(nextBlock.content) && nextBlock.content.length === 0;
          const target = empty ? nextBlock : editor.insertBlocks([{ type: "paragraph" }], block.id, "after")[0];
          if (target !== undefined) editor.setTextCursorPosition(target.id, "start");
        });
        return { type: "divider", props: {} };
      },
    },
  ],
});

const quoteShortcuts = createExtension({
  key: "quote-block-shortcuts",
  inputRules: [{ find: /^["“”]\s$/, replace: () => ({ type: "quote", props: {} }) }],
});

const toggleShortcut = createExtension({
  key: "toggle-list-item-input-rule",
  inputRules: [{ find: /^>\s$/, replace: () => ({ type: "toggleListItem", props: {} }) }],
});

const LIST_ITEMS: readonly string[] = ["bulletListItem", "numberedListItem", "checkListItem", "toggleListItem"];

/** Notion: Enter on an empty nested list item outdents it (BlockNote turns it into a nested paragraph instead).
 *  At the top level BlockNote's own handling (back to a paragraph) is kept. */
export const listEnterOutdent = createExtension({
  key: "list-enter-outdent",
  keyboardShortcuts: {
    Enter: ({ editor }) => {
      const { block, parentBlock } = editor.getTextCursorPosition();
      const empty = Array.isArray(block.content) && block.content.length === 0;
      if (parentBlock === undefined || !empty || !LIST_ITEMS.includes(block.type)) return false;
      editor.unnestBlock();
      return true;
    },
  },
});

export const editorSchema = BlockNoteSchema.create({
  blockSpecs: {
    bulletListItem,
    checkListItem,
    codeBlock,
    divider: { ...divider, extensions: [dividerShortcuts] },
    file,
    image,
    numberedListItem,
    paragraph: { ...paragraph, extensions: [...(paragraph.extensions ?? []), pastePageLink(), blockKeys] },
    quote: { ...quote, extensions: [quoteShortcuts] },
    table,
    toggleListItem: { ...toggleListItem, extensions: [...(toggleListItem.extensions ?? []), toggleShortcut] },
    heading: createHeadingBlockSpec({ levels: [1, 2, 3] }),
    ...blockRegistry.specs,
  },
  inlineContentSpecs: { ...defaultInlineContentSpecs, mention: Mention, pageMention: PageMention, dateMention: DateMention },
});

export type EditorSchema = typeof editorSchema;
