// Pasted text. BlockNote reads any plain text as Markdown/HTML, which silently drops `<String>`, turns `__init__`
// bold and eats the "1999." of a sentence. Here text is Markdown only when it clearly looks like it, and what is
// literal inside it is escaped first.
import { isAllowedMediaUrl } from "@tn/core/contracts";
import type { BlockNoteEditor } from "@blocknote/core";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- takes the app's typed editor
type Editor = BlockNoteEditor<any, any, any>;

const BLOCK_SYNTAX = [
  /^ {0,3}#{1,6} \S/m,
  /^\s*[-*+] \S/m,
  /^\s*1[.)] \S/m,
  /^\s*\d{1,2}[.)] .*\n\s*\d{1,2}[.)] /m,
  /^ {0,3}> \S/m,
  /^\s*(```|~~~)/m,
  /^\s*\|?[ :|-]*-{3}[ :|-]*\|[ :|-]*$/m,
  /^ {0,3}(-{3,}|\*{3,})\s*$/m,
  /\[[^\]\n]+\]\([^)\s]+\)/,
  /https?:\/\/\S/,
  /`[^`\n]+`/,
];

// Emphasis only at word edges, so `src/*.ts, lib/*.ts` and `__init__` are not; `__bold words__` needs a space.
const open = (mark: string): string => `(?<![\\w*_~/\\\\.])${mark}(?![\\s*_~./])`;
const close = (mark: string): string => `(?<![\\s/\\\\])${mark}(?![\\w*_~])`;
const EMPHASIS = ["\\*\\*\\*", "\\*\\*", "\\*", "___", "__", "_", "~~"].map((mark) => {
  const body = mark === "__" || mark === "___" ? "[^\\n]*?\\s[^\\n]*?" : "[^\\n]+?";
  return new RegExp(`(${open(mark)})(${body})(${close(mark)})`, "g");
});

/** Code spans, escapes and URLs, which are left exactly as written. */
const PROTECTED = /\\.|(`+)[^`]*?\1|<https?:\/\/[^\s<>]+>|\]\([^)\n]*\)|https?:\/\/[^\s<>)]+/g;

/** The line with protected spans blanked to `x` (same length) and real emphasis delimiters to brackets. */
function maskOf(line: string): string {
  let mask = line.replace(PROTECTED, (span) => "x".repeat(span.length));
  for (const pattern of EMPHASIS) {
    mask = mask.replace(pattern, (...[, left = "", body = "", right = ""]: string[]) => {
      return "(".repeat(left.length) + body + ")".repeat(right.length);
    });
  }
  return mask;
}

export function looksLikeMarkdown(text: string): boolean {
  if (BLOCK_SYNTAX.some((pattern) => pattern.test(text))) return true;
  return text.split("\n").some((line) => EMPHASIS.some((pattern) => line.replace(PROTECTED, "x").search(pattern) >= 0));
}

function escapeLine(line: string): string {
  if (/^\s*([-*_])( *\1){2,} *$/.test(line)) return line;
  const bullet = /^\s*[*+-] /.exec(line)?.[0] ?? "";
  const rest = line.slice(bullet.length);
  const mask = maskOf(rest);
  let out = "";
  for (let i = 0; i < rest.length; i += 1) {
    const stray = mask[i] === "*" || mask[i] === "_" || (mask[i] === "<" && /[A-Za-z/!?]/.test(rest[i + 1] ?? ""));
    out += stray ? `\\${rest.charAt(i)}` : rest.charAt(i);
  }
  // A year or a big number at the start of a line is a sentence, not a numbered list.
  return bullet + out.replace(/^(\s*\d{3,})([.)]\s)/, "$1\\$2");
}

/** A line that is not part of a Markdown block (list, heading, quote, table, fence, rule or indented text). */
const PLAIN_LINE = /^(?!\s|[#>|]|[-*+] |\d{1,3}[.)] |```|~~~|(?:[-=_*] *){3,}$)[^|]+$/;

const FENCED_BLOCK = /^ {0,3}(```|~~~)[\s\S]*?^ {0,3}\1.*$/gm;

/**
 * Each plain line is its own block, as in a paste without Markdown: otherwise one URL or bold word would join the
 * neighbouring lines into a single paragraph. Text that separates its paragraphs with blank lines (a hard-wrapped
 * README) already says where blocks end, so it is left as written.
 */
export function splitPlainLines(markdown: string): string {
  if (/\n[ \t]*\n/.test(markdown.replace(FENCED_BLOCK, "x").trim())) return markdown;
  let fenced = false;
  const out: string[] = [];
  for (const line of markdown.split("\n")) {
    if (!fenced && PLAIN_LINE.test(line) && (out.at(-1) ?? "").trim() !== "") out.push("");
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    out.push(line);
  }
  return out.join("\n");
}

/** Markdown with the literal `<`, `*`, `_` and "1999." escaped; fenced code is untouched. */
export function escapeLiterals(markdown: string): string {
  let fenced = false;
  return markdown
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fenced = !fenced;
        return line;
      }
      return fenced ? line : escapeLine(line);
    })
    .join("\n");
}

/** The HTML without images that could never load (file:, data: and the like); their alt text stays. */
export function withoutDeadImages(html: string): string | null {
  if (!/<img[\s/>]/i.test(html)) return null;
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const dead = [...parsed.querySelectorAll("img")].filter((img) => !isAllowedMediaUrl(img.getAttribute("src") ?? ""));
  for (const img of dead) img.replaceWith(img.getAttribute("alt") ?? "");
  return dead.length === 0 ? null : parsed.body.innerHTML;
}

/** Clipboard kinds BlockNote reads itself: its own copies, code from an editor, declared Markdown and files. */
const NATIVE = ["blocknote/html", "vscode-editor-data", "text/markdown", "Files"];

/** Cmd/Ctrl+Shift+V ("paste and match style"), which ProseMirror notes on the view. */
function shiftHeld(editor: Editor): boolean {
  const input: unknown = Reflect.get(editor.prosemirrorView, "input");
  return typeof input === "object" && input !== null && "shiftKey" in input && input.shiftKey === true;
}

/**
 * Runs a paste without ProseMirror's "this is a paste" mark: the paste rules act on that mark and would turn the
 * `__init__` or `*.ts` kept literal here back into bold and italics.
 */
function asWritten(editor: Editor, paste: () => void): void {
  const view = editor.prosemirrorView;
  const dispatch = view.dispatch;
  view.dispatch = (tr) => dispatch(tr.setMeta("uiEvent", undefined));
  try {
    paste();
  } finally {
    view.dispatch = dispatch;
  }
}

/** Pastes outside text; false when BlockNote's own handling is the right one. */
export function pasteText(editor: Editor, event: ClipboardEvent): boolean {
  const data = event.clipboardData;
  if (data === null || editor.getTextCursorPosition().block.type === "codeBlock") return false;
  if (NATIVE.some((type) => data.types.includes(type))) return false;
  const text = data.getData("text/plain").replace(/\r\n?/g, "\n");
  const html = data.getData("text/html");
  if (text !== "" && shiftHeld(editor)) asWritten(editor, () => editor.pasteText(text));
  else if (looksLikeMarkdown(text)) asWritten(editor, () => editor.pasteMarkdown(splitPlainLines(escapeLiterals(text))));
  else if (html !== "") {
    const cleaned = withoutDeadImages(html);
    if (cleaned === null) return false;
    editor.pasteHTML(cleaned);
  } else if (text !== "") asWritten(editor, () => editor.pasteText(text));
  else return false;
  return true;
}
