// Changing the type of one or many blocks, as one undo step, with the caret or selection kept.
import type { BlockNoteEditor, PartialBlock } from "@blocknote/core";
import { TextSelection } from "prosemirror-state";
import { randomUuid } from "../../common/id/randomUuid.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- takes the app's typed editor and an extension's untyped one
export type AnyEditor = BlockNoteEditor<any, any, any>;
type PmNode = AnyEditor["prosemirrorState"]["doc"];

export interface Picked {
  id: string;
  type: string;
  text: string;
  /** Rich text content; false for code (plain text), tables, files and database blocks. */
  inline: boolean;
  checked: boolean;
  from: number;
  to: number;
}

export interface TurnUpdate {
  type: string;
  props?: Record<string, unknown> | undefined;
}

/** Every block whose own text the selection touches, nested ones included, in document order. */
export function selectedBlocks(editor: AnyEditor): Picked[] {
  const { doc, selection } = editor.prosemirrorState;
  const picked: Picked[] = [];
  doc.nodesBetween(selection.from, selection.to, (node, pos) => {
    const content = node.type.name === "blockContainer" ? node.firstChild : null;
    if (content === null) return true;
    const start = pos + 2;
    const end = pos + content.nodeSize;
    // A selection that only reaches a line's end or the next line's start selects nothing of that block.
    const untouched = start < end && !selection.empty && (selection.from === end || selection.to === start);
    if (selection.from <= end && selection.to >= start && !untouched) {
      picked.push({
        id: String(node.attrs["id"]),
        type: content.type.name,
        text: content.textContent,
        inline: content.type.spec.content === "inline*",
        checked: content.attrs["checked"] === true,
        from: start,
        to: end,
      });
    }
    return true;
  });
  return picked;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Ends the collaboration undo step, so one Cmd+Z reverts exactly the change made here. */
function breakUndo(editor: AnyEditor): void {
  const state = editor.prosemirrorState;
  for (const plugin of state.plugins) {
    const pluginState: unknown = plugin.getState(state);
    const manager = isRecord(pluginState) ? pluginState["undoManager"] : undefined;
    if (isRecord(manager) && typeof manager["stopCapturing"] === "function") manager["stopCapturing"]();
  }
}

export function asOneStep(editor: AnyEditor, change: () => void): void {
  breakUndo(editor);
  change();
  breakUndo(editor);
}

/** The block's content node and the position where its text starts. */
function contentOf(doc: PmNode, id: string): { node: PmNode; start: number } | null {
  let found: { node: PmNode; start: number } | null = null;
  doc.descendants((node, pos) => {
    const content = node.type.name === "blockContainer" && node.attrs["id"] === id ? node.firstChild : null;
    if (content !== null) found = { node: content, start: pos + 2 };
    return found === null;
  });
  return found;
}

/** The block's text as read on screen: marks dropped, line breaks and mention names kept. */
function plainText(editor: AnyEditor, id: string): string {
  const found = contentOf(editor.prosemirrorState.doc, id);
  if (found === null) return "";
  let text = "";
  found.node.forEach((child, offset) => {
    if (child.isText) text += child.text ?? "";
    else if (child.type.name === "hardBreak") text += "\n";
    else text += editor.prosemirrorView.nodeDOM(found.start + offset)?.textContent ?? "";
  });
  return text;
}

/** A selection end as "this many characters into that block", which survives a rebuilt block. */
interface Spot {
  id: string;
  offset: number;
}

function spotAt(doc: PmNode, pos: number): Spot | null {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (node.type.name === "blockContainer") return { id: String(node.attrs["id"]), offset: Math.max(0, pos - $pos.start(depth) - 1) };
  }
  return null;
}

/** Finds the spot again; a code block split into lines moves it to the paragraph holding its line. */
function posOf(doc: PmNode, spot: Spot, split: ReadonlyMap<string, ReadonlyArray<{ id: string; length: number }>>): number | null {
  let { id, offset } = spot;
  for (const line of split.get(spot.id) ?? []) {
    id = line.id;
    if (offset <= line.length) break;
    offset -= line.length + 1;
  }
  const found = contentOf(doc, id);
  return found === null ? null : found.start + Math.min(offset, found.node.content.size);
}

const KEPT_PROPS = ["textColor", "backgroundColor", "textAlignment"] as const;

/** Headings (unless they toggle), quotes and code cannot hold blocks, as in Notion. */
function holdsNoChildren(type: string, props: Record<string, unknown>): boolean {
  return type === "quote" || type === "codeBlock" || (type === "heading" && props["isToggleable"] !== true);
}

interface Conversion {
  editor: AnyEditor;
  update: TurnUpdate;
  /** Each target's on-screen text, read before the change. */
  texts: ReadonlyMap<string, string>;
  /** Lines a code block was split into, by the old block's id. */
  split: Map<string, Array<{ id: string; length: number }>>;
}

type Found = NonNullable<ReturnType<AnyEditor["getBlock"]>>;

function replaceWith(editor: AnyEditor, id: string, blocks: object[]): void {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- BlockNote cannot relate a rebuilt block to its block union
  editor.replaceBlocks([id], blocks as PartialBlock[]);
}

/** The colours and alignment the new type also has. */
function keptProps(editor: AnyEditor, block: Found, type: string): Record<string, unknown> {
  const schema: Record<string, unknown> = editor.schema.blockSchema[type]?.propSchema ?? {};
  const current: Record<string, unknown> = block.props;
  // A background that is only the old type's default does not follow: a callout's gray, or none for a new callout.
  const fallback = (of: string): unknown => (of === "callout" ? "gray" : "default");
  const plain = (key: string): boolean => key === "backgroundColor" && current[key] === fallback(block.type);
  const kept: Record<string, unknown> = Object.fromEntries(
    KEPT_PROPS.filter((key) => key in schema && key in current).map((key) => [
      key,
      plain(key) ? fallback(type) : current[key],
    ]),
  );
  // A callout has one colour: coloured text gets the outlined box.
  const coloured = type === "callout" && (kept["textColor"] ?? "default") !== "default";
  return coloured ? { ...kept, backgroundColor: "default" } : kept;
}

/** Code back to Text: one paragraph per line, the first keeping the block's id. */
function splitLines({ editor, update, texts, split }: Conversion, block: Found): void {
  const lines = (texts.get(block.id) ?? "").split("\n");
  const ids = lines.map((line, index) => ({ id: index === 0 ? block.id : randomUuid(), length: line.length }));
  split.set(block.id, ids);
  const props = { ...keptProps(editor, block, update.type), ...update.props };
  replaceWith(
    editor,
    block.id,
    lines.map((content, index) => ({ type: update.type, props, id: ids[index]?.id, content, children: index === lines.length - 1 ? block.children : [] })),
  );
}

function retype({ editor, update: { type, props = {} }, texts }: Conversion, block: Found): void {
  const plain = type === "codeBlock" || block.type === "codeBlock";
  const content = plain ? (texts.get(block.id) ?? "") : block.content;
  const effective: Record<string, unknown> = { ...(block.type === type ? block.props : {}), ...props };
  if (block.children.length > 0 && holdsNoChildren(type, effective)) {
    // The children move out to follow the block.
    const moved = { id: block.id, type, props: { ...keptProps(editor, block, type), ...effective }, content, children: [] };
    replaceWith(editor, block.id, [moved, ...block.children]);
  } else {
    const next = block.type === type ? props : { ...keptProps(editor, block, type), ...props };
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- BlockNote cannot relate a generic patch to its block union
    editor.updateBlock(block.id, { type, props: next, ...(plain ? { content } : {}) } as PartialBlock);
  }
}

function convert(conversion: Conversion, id: string): boolean {
  const { editor, update } = conversion;
  const block = editor.getBlock(id);
  // Only text blocks can change type; a table, file or database view would lose its content.
  if (block === undefined || !Array.isArray(block.content)) return false;
  const current: Record<string, unknown> = block.props;
  if (block.type === update.type && Object.entries(update.props ?? {}).every(([key, value]) => current[key] === value)) return false;
  if (block.type === "codeBlock" && update.type === "paragraph") splitLines(conversion, block);
  else retype(conversion, block);
  return true;
}

/** Turns every given text block into `update`, in place: same ids, text and colours, one undo step. */
export function applyTurnInto(editor: AnyEditor, blocks: ReadonlyArray<{ id: string }>, update: TurnUpdate): boolean {
  if (!editor.isEditable) return false;
  const { doc, selection } = editor.prosemirrorState;
  const anchor = selection instanceof TextSelection ? spotAt(doc, selection.anchor) : null;
  const head = selection instanceof TextSelection ? spotAt(doc, selection.head) : null;
  const texts = new Map(blocks.map(({ id }) => [id, plainText(editor, id)]));
  const conversion: Conversion = { editor, update, texts, split: new Map() };
  let changed = false;
  asOneStep(editor, () => {
    editor.transact((tr) => {
      for (const { id } of blocks) changed = convert(conversion, id) || changed;
      if (!changed || anchor === null || head === null) return;
      const from = posOf(tr.doc, anchor, conversion.split);
      const to = posOf(tr.doc, head, conversion.split);
      if (from !== null && to !== null) tr.setSelection(TextSelection.between(tr.doc.resolve(from), tr.doc.resolve(to)));
    });
  });
  return changed;
}
