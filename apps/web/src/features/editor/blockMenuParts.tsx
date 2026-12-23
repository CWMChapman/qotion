// Parts of the block handle menu: icons, labels, shortcuts, the "Turn into" and "Color" items and the target tint.
import {
  BlockColorsItem,
  blockTypeSelectItems,
  type BlockTypeSelectItem,
  useComponentsContext,
} from "@blocknote/react";
import { useEffect } from "react";
import type { ReactElement } from "react";
import { applyBlockLabels, BLOCK_LABELS } from "./blocks/database-view/slashItems.ts";
import { highlightOverlay } from "./comments/highlightOverlay.ts";
import type { EditorSchema } from "./schema.ts";
import { applyTurnInto } from "./turnInto.ts";

type Editor = EditorSchema["BlockNoteEditor"];
type Block = EditorSchema["Block"];

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const DUPLICATE_HINT = IS_MAC ? "⌘D" : "Ctrl+D";
export const COMMENT_HINT = IS_MAC ? "⌘⇧M" : "Ctrl+Shift+M";

const hasMod = (event: KeyboardEvent): boolean => (IS_MAC ? event.metaKey : event.ctrlKey) && !event.altKey;

export function isDuplicateKey(event: KeyboardEvent): boolean {
  return hasMod(event) && !event.shiftKey && event.key.toLowerCase() === "d";
}

export function isCommentKey(event: KeyboardEvent): boolean {
  return hasMod(event) && event.shiftKey && event.key.toLowerCase() === "m";
}

export function isBlockMenuKey(event: KeyboardEvent): boolean {
  return hasMod(event) && event.key === "/";
}

const ICONS = {
  turnInto: "M3 5h9l-2.5-2.5M13 11H4l2.5 2.5",
  link: "M6.5 9.5l3-3M7 4.5l1-1a2.8 2.8 0 014 4l-1 1M9 11.5l-1 1a2.8 2.8 0 01-4-4l1-1",
  duplicate: "M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3",
  comment: "M2.5 3.5h11v8h-6l-3 2.5v-2.5h-2z",
  remove: "M3 4.5h10M6 4.5v-2h4v2M4.5 4.5l.5 9h6l.5-9",
  color: "M3 13.5h10M5 10.5l3-8 3 8M6 8h4",
  smile: "M8 14A6 6 0 108 2a6 6 0 000 12zM5.5 9.5c1.4 1.6 3.6 1.6 5 0M6 6.2v.4M10 6.2v.4",
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name }: { name: IconName }): ReactElement {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

export function Label({ text, hint }: { text: string; hint?: string }): ReactElement {
  return (
    <span className="block-menu__label">
      {text}
      {hint === undefined ? null : <kbd className="block-menu__shortcut">{hint}</kbd>}
    </span>
  );
}

/** BlockNote's Color submenu takes no icon, so the glyph is drawn inside its label, in the icon column. */
export function ColorItem(): ReactElement {
  return (
    <BlockColorsItem>
      <span className="block-menu__iconed">
        <Icon name="color" />
        <Label text="Color" />
      </span>
    </BlockColorsItem>
  );
}

/** BlockNote has no icon for it in its type select. */
function CodeIcon({ size = 16 }: { size?: number | string }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
      <path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5" />
    </svg>
  );
}

function CalloutIcon({ size = 16 }: { size?: number | string }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
      <path d="M2 3.5h12v9H2zM5 6.5v3M8 8h3.5" />
    </svg>
  );
}

/** BlockNote's block types under the slash menu's names, plus Callout (after Quote) and Code. */
export function turnIntoItems(editor: Editor): BlockTypeSelectItem[] {
  applyBlockLabels(editor.dictionary);
  const items = blockTypeSelectItems(editor);
  const callout = { name: "Callout", type: "callout", icon: CalloutIcon };
  const after = items.findIndex((item) => item.type === "quote") + 1;
  return [...items.slice(0, after), callout, ...items.slice(after), { name: BLOCK_LABELS.code_block, type: "codeBlock", icon: CodeIcon }];
}

interface TurnIntoItemProps {
  editor: Editor;
  block: Block;
  targets: Block[];
  /** Called after a type is picked. */
  onTurned: () => void;
}

export function TurnIntoItem({ editor, block, targets, onTurned }: TurnIntoItemProps): ReactElement | null {
  const Components = useComponentsContext();
  // Only text blocks can change type; a table, file or database view would lose its content.
  if (!Components || !Array.isArray(block.content)) return null;
  const { Menu } = Components.Generic;
  return (
    <Menu.Root position="right" sub portalElement={null}>
      <Menu.Trigger sub>
        <Menu.Item className="bn-menu-item" subTrigger icon={<Icon name="turnInto" />}>
          <Label text="Turn into" />
        </Menu.Item>
      </Menu.Trigger>
      <Menu.Dropdown sub className="bn-menu-dropdown">
        {turnIntoItems(editor).map((item) => (
          <Menu.Item
            key={item.name}
            className="bn-menu-item"
            icon={<item.icon size={16} />}
            onClick={() => {
              applyTurnInto(editor, targets, item);
              onTurned();
            }}
          >
            {item.name}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu.Root>
  );
}

/** Tints the blocks a menu acts on, with an overlay outside the editor (see comments/highlightOverlay.ts). */
export function useBlockTint(editor: Editor, blockIds: string | readonly string[] | undefined): void {
  const key = typeof blockIds === "string" ? blockIds : (blockIds?.join(" ") ?? "");
  useEffect(() => {
    const stops = key
      .split(" ")
      .filter(Boolean)
      .map((id) => {
        const selector = `[data-node-type="blockContainer"][data-id="${CSS.escape(id)}"]`;
        const find = (): HTMLElement | undefined => editor.domElement?.querySelector<HTMLElement>(selector) ?? undefined;
        return highlightOverlay(find, { className: "block-menu-target" });
      });
    return () => stops.forEach((stop) => stop());
  }, [editor, key]);
}
