// Pasting a Notion callout, written as `<aside>` in Markdown or HTML: its emoji becomes the icon and the rest of
// the aside stays nested. BlockNote's own parser keeps the emoji in the text and flattens the children.
import type { BlockNoteEditor, PartialBlock } from "@blocknote/core";
import { asOneStep } from "../../turnInto.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- takes the app's typed editor
type Editor = BlockNoteEditor<any, any, any>;
type Block = ReturnType<Editor["tryParseHTMLToBlocks"]>[number];

// Opening tags at the start of a line and closing tags at the end of one.
const TAG = /^[ \t]*<aside>|<\/aside>[ \t]*$/gm;
const SLOT = /^tn-callout-slot-(\d+)$/;
const EMOJI = /^\s*((?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*))[ \t]*\n?/u;

const slot = (index: number): string => `tn-callout-slot-${String(index)}`;

function textOf(block: Block): string {
  const content: unknown = block.content;
  if (!Array.isArray(content)) return "";
  return content.map((item: unknown) => (typeof item === "object" && item !== null && "text" in item ? String(item.text) : "")).join("");
}

/** The leading emoji of the inline content, and the content without it. */
function splitIcon(content: unknown[]): { icon: string | undefined; content: unknown[] } {
  const [first, ...rest] = content;
  if (typeof first !== "object" || first === null || !("text" in first)) return { icon: undefined, content };
  const text = String(first.text);
  const match = EMOJI.exec(text);
  if (match === null) return { icon: undefined, content };
  const left = text.slice(match[0].length);
  return { icon: match[1], content: left === "" ? rest : [{ ...first, text: left }, ...rest] };
}

/** One callout from the blocks parsed out of an aside. */
export function toCallout(blocks: Block[]): object {
  const [first, ...rest] = blocks;
  if (first?.type !== "paragraph") return { type: "callout", children: blocks };
  const head = splitIcon(Array.isArray(first.content) ? first.content : []);
  let { content } = head;
  let children = [...first.children, ...rest];
  const [next, ...after] = children;
  // The emoji alone on its line: the following paragraph is the callout's text.
  if (content.length === 0 && next?.type === "paragraph" && Array.isArray(next.content)) {
    content = next.content;
    children = [...next.children, ...after];
  }
  return { type: "callout", ...(head.icon === undefined ? {} : { props: { icon: head.icon } }), content, children };
}

/** The text with each outermost aside replaced by a slot; nested asides stay inside their parent's text. */
function splitAsides(text: string): { outer: string; asides: string[] } {
  const asides: string[] = [];
  let outer = "";
  let depth = 0;
  let open = { from: 0, to: 0 };
  let end = 0;
  for (const match of text.matchAll(TAG)) {
    const to = match.index + match[0].length;
    if (!match[0].includes("</")) {
      if (depth === 0) open = { from: match.index, to };
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
      if (depth > 0) continue;
      outer += `${text.slice(end, open.from)}\n${slot(asides.push(text.slice(open.to, match.index).trim()) - 1)}\n`;
      end = to;
    }
  }
  return { outer: outer + text.slice(end), asides };
}

function fromMarkdown(editor: Editor, text: string): object[] | null {
  const { outer, asides } = splitAsides(text);
  return assemble(
    editor.tryParseMarkdownToBlocks(outer),
    asides.map((inner) => fromMarkdown(editor, inner)),
  );
}

function fromHtml(editor: Editor, html: string): object[] | null {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const asides: string[] = [];
  for (const aside of parsed.querySelectorAll("aside")) {
    // A nested aside left with its parent, and is split out when the parent's HTML is parsed.
    if (!aside.isConnected) continue;
    const marker = parsed.createElement("p");
    marker.textContent = slot(asides.push(aside.innerHTML) - 1);
    aside.replaceWith(marker);
  }
  return assemble(
    editor.tryParseHTMLToBlocks(parsed.body.innerHTML),
    asides.map((inner) => fromHtml(editor, inner)),
  );
}

function fill(blocks: Block[], callouts: object[], placed: Set<number>): object[] {
  return blocks.flatMap((block): object[] => {
    const children = fill(block.children, callouts, placed);
    const match = SLOT.exec(textOf(block).trim());
    const index = Number(match?.[1] ?? -1);
    const callout = callouts[index];
    if (callout === undefined) return [{ ...block, children }];
    placed.add(index);
    // A list item holding only the aside keeps its bullet, with the callout inside.
    return block.type === "paragraph" ? [callout, ...children] : [{ ...block, content: [], children: [callout, ...children] }];
  });
}

/** The outer blocks with each aside's callout in its slot; null when one has no block to go in (a table cell). */
function assemble(outer: Block[], asides: Array<object[] | null>): object[] | null {
  const callouts: object[] = [];
  for (const inner of asides) {
    if (inner === null) return null;
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- rebuilt blocks of this editor's own parser
    callouts.push(toCallout(inner as Block[]));
  }
  const placed = new Set<number>();
  const blocks = fill(outer, callouts, placed);
  return placed.size === callouts.length ? blocks : null;
}

/** Whether the aside is source text being shown as code, not a callout. */
function quotedAsCode(html: string): boolean {
  const code = new DOMParser().parseFromString(html, "text/html").querySelectorAll("pre, code");
  return [...code].some((element) => element.textContent?.includes("<aside>") === true);
}

function blocksFrom(editor: Editor, data: DataTransfer): object[] | null {
  // The app's own copies and code from an editor keep their usual handling.
  if (data.types.includes("blocknote/html") || data.types.includes("vscode-editor-data")) return null;
  const html = data.getData("text/html");
  if (/<aside[\s>]/i.test(html)) return fromHtml(editor, html);
  const text = data.getData("text/markdown") || data.getData("text/plain");
  if (splitAsides(text.replace(/\r\n/g, "\n")).asides.length === 0 || quotedAsCode(html)) return null;
  return fromMarkdown(editor, text.replace(/\r\n/g, "\n"));
}

/** Inserts a pasted aside at the caret; false when the paste holds none and BlockNote should handle it. */
export function pasteCallout(editor: Editor, event: ClipboardEvent): boolean {
  const data = event.clipboardData;
  const current = editor.getTextCursorPosition().block;
  if (data === null || current.type === "codeBlock" || !Array.isArray(current.content)) return false;
  const blocks = blocksFrom(editor, data);
  if (blocks === null || blocks.length === 0) return false;
  asOneStep(editor, () => {
    editor.transact((tr) => {
      if (!tr.selection.empty) tr.deleteSelection();
      const target = editor.getTextCursorPosition().block;
      const empty = target.type === "paragraph" && Array.isArray(target.content) && target.content.length === 0 && target.children.length === 0;
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- rebuilt blocks of this editor's own parser
      const partial = blocks as PartialBlock[];
      const inserted = empty ? editor.replaceBlocks([target], partial).insertedBlocks : editor.insertBlocks(partial, target, "after");
      const last = inserted.at(-1);
      if (last !== undefined && Array.isArray(last.content)) editor.setTextCursorPosition(last, "end");
    });
  });
  return true;
}
