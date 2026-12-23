// BlockNote editor for a page body. Lazy-loaded through
// index.ts so the database views paint before the editor bundle arrives.
import { useCallback, useEffect, useRef } from "react";
import type { ReactElement } from "react";
import type { PartialBlock } from "@blocknote/core";
import { getDefaultReactSlashMenuItems, useCreateBlockNote } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";
import "@blocknote/core/fonts/inter.css";
import "@blocknote/mantine/style.css";
import "./Editor.css";
import { useTheme } from "../../common/theme/index.ts";
import { SlashController } from "./blocks/database-view/SlashController.tsx";
import { buildSlashMenuItems } from "./blocks/database-view/slashItems.ts";

const DEBOUNCE_MS = 300;

export interface EditorProps {
  docKey: string;
  initialBlocks: unknown[] | undefined;
  onChange: (blocks: unknown[]) => void;
  editable?: boolean;
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

// Stored bodies are unknown data: a block is usable only when it is an object with a string
// `type`; anything else is discarded and the editor starts empty.
function isPartialBlockArray(x: unknown): x is PartialBlock[] {
  return Array.isArray(x) && x.every((block) => isRecord(block) && typeof block["type"] === "string");
}

function initialContentOf(initialBlocks: unknown[] | undefined): PartialBlock[] | undefined {
  if (!isPartialBlockArray(initialBlocks) || initialBlocks.length === 0) {
    return undefined;
  }
  return initialBlocks;
}

/** One mounted editor. Remounted by EditorImpl whenever docKey changes (see the `key` prop). */
function EditorDoc({ initialBlocks, onChange, editable }: Omit<EditorProps, "docKey">): ReactElement {
  const { mode } = useTheme();
  const editor = useCreateBlockNote({ initialContent: initialContentOf(initialBlocks) });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(
    () => () => {
      if (timer.current !== undefined) {
        clearTimeout(timer.current);
        timer.current = undefined;
        onChangeRef.current(editor.document);
      }
    },
    [editor],
  );

  const allItems = useCallback(() => buildSlashMenuItems(getDefaultReactSlashMenuItems(editor), null), [editor]);

  const handleChange = (): void => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = undefined;
      onChangeRef.current(editor.document);
    }, DEBOUNCE_MS);
  };

  return (
    <BlockNoteView editor={editor} theme={mode} editable={editable ?? true} slashMenu={false} onChange={handleChange}>
      <SlashController allItems={allItems} />
    </BlockNoteView>
  );
}

/** Lazy target of features/editor/index.ts; the `key` prop recreates the editor per document. */
export function EditorImpl(props: EditorProps): ReactElement {
  return (
    <EditorDoc
      key={props.docKey}
      initialBlocks={props.initialBlocks}
      onChange={props.onChange}
      editable={props.editable}
    />
  );
}
