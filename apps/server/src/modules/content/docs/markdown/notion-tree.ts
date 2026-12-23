// Notion-flavoured Markdown's container tags (`<callout>`, `<aside>`, `<toggle>`, `<details>`, `<columns>`) and its
// older `▶` toggles, cut out of the text into a tree. Code fences keep their text; an unclosed tag keeps its lines as
// ordinary text, as in the Notion importer.

export type ContainerTag = "callout" | "aside" | "toggle" | "details" | "columns" | "column";
export type TextLine = { kind: "line"; text: string; code: boolean };
export type Container = { kind: "container"; tag: ContainerTag; attrs: Record<string, string>; title?: string; items: TreeItem[] };
export type TreeItem = TextLine | Container;

const TAGS: ReadonlySet<string> = new Set(["callout", "aside", "toggle", "details", "columns", "column", "summary"]);
const TAG = /<(\/?)(callout|aside|toggle|details|summary|columns|column)\b((?:\s+[\w-]+="[^"]*")*)\s*>/g;
const ATTR = /([\w-]+)="([^"]*)"/g;
const FENCE = /^\s*(```+|~~~+)/;
const ARROW_TOGGLE = /^(\s*)▶\s*(?:(#{1,4})\s+)?(.*)$/;
const HEADING_TOGGLE = /^(\s*)(#{1,4})\s+(.*?)\s*\{(?:[\w-]+="[^"]*"\s*)*toggle="true"(?:\s*[\w-]+="[^"]*")*\s*\}\s*$/;

type Frame = Container & { summary: boolean; fresh: boolean };

const isTag = (name: string): name is ContainerTag | "summary" => TAGS.has(name);
const width = (line: string): number => [...line.slice(0, line.length - line.trimStart().length)].reduce((n, c) => n + (c === "\t" ? 4 : 1), 0);

/** The code fence open after `line`, or null. */
function fenceAfter(open: string | null, line: string): string | null {
  const mark = FENCE.exec(line)?.[1];
  if (mark === undefined) return open;
  if (open === null) return mark;
  return mark.startsWith(open) && line.trim() === mark ? null : open;
}

function attrsOf(raw: string): Record<string, string> {
  return Object.fromEntries([...raw.matchAll(ATTR)].map((m) => [m[1] ?? "", m[2] ?? ""]));
}

/** Notion's older toggles, `▶ text` or `# Heading {toggle="true"}` over indented children, as `<toggle>` tags. */
export function arrowTogglesToTags(lines: readonly string[]): string[] {
  const out: string[] = [];
  const open: number[] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const fenced = fence !== null;
    fence = fenceAfter(fence, line);
    if (!fenced && line.trim() !== "") {
      while (open.length > 0 && width(line) <= (open.at(-1) ?? 0)) {
        open.pop();
        out.push("</toggle>");
      }
    }
    const m = fenced ? null : (ARROW_TOGGLE.exec(line) ?? HEADING_TOGGLE.exec(line));
    if (m === null) {
      out.push(line);
      continue;
    }
    open.push(width(line));
    const heading = m[2] === undefined ? "" : ` heading="h${m[2].length}"`;
    out.push(`<toggle${heading}>${m[3] ?? ""}`);
  }
  return [...out, ...open.map(() => "</toggle>")];
}

/** Strips the indent the container's lines share, so that Notion's tab-indented children are not read as code. */
function dedent(items: TreeItem[]): void {
  const lines = items.filter((i): i is TextLine => i.kind === "line" && i.text.trim() !== "");
  const cut = Math.min(...lines.map((l) => l.text.length - l.text.trimStart().length));
  if (!Number.isFinite(cut) || cut === 0) return;
  for (const line of lines) line.text = line.text.slice(Math.min(cut, line.text.length - line.text.trimStart().length));
}

class TreeBuilder {
  readonly root: Frame = { kind: "container", tag: "columns", attrs: {}, items: [], summary: false, fresh: false };
  private stack: Frame[] = [this.root];

  private get top(): Frame {
    return this.stack.at(-1) ?? this.root;
  }

  text(text: string, code: boolean): void {
    const top = this.top;
    if (top.summary) top.title = `${top.title ?? ""}${text}`;
    else if (top.fresh && top.tag !== "columns" && top.tag !== "column" && !code) top.title = text;
    else top.items.push({ kind: "line", text, code });
    top.fresh = false;
  }

  tag(slash: string, name: ContainerTag | "summary", attrs: string): void {
    const top = this.top;
    if (name === "summary") {
      top.summary = slash === "" && top.tag === "details";
      if (top.summary) top.title = "";
      return;
    }
    if (slash === "") {
      const frame: Frame = { kind: "container", tag: name, attrs: attrsOf(attrs), items: [], summary: false, fresh: true };
      top.items.push(frame);
      this.stack.push(frame);
      return;
    }
    const at = this.stack.findLastIndex((f) => f.tag === name && f !== this.root);
    if (at === -1) return; // a stray closing tag is dropped
    for (const frame of this.stack.splice(at).reverse()) dedent(frame.items);
  }

  line(line: string, code: boolean): void {
    if (code) return this.text(line, true);
    let last = 0;
    let tagged = false;
    for (const m of line.matchAll(TAG)) {
      const name = m[2] ?? "";
      if (!isTag(name)) continue;
      const before = line.slice(last, m.index);
      // Text before the first tag keeps its indent, which `dedent` needs; text after a tag on the line is trimmed.
      if (before.trim() !== "") this.text(tagged ? before.trim() : before.trimEnd(), false);
      this.tag(m[1] ?? "", name, m[3] ?? "");
      last = m.index + m[0].length;
      tagged = true;
    }
    const rest = line.slice(last);
    if (!tagged) this.text(line, false);
    else if (rest.trim() !== "") this.text(rest.trim(), false);
    this.top.fresh = false; // only text on the opening tag's own line is its title
  }

  /** Unclosed containers give their lines back to their parent, in place. */
  finish(): TreeItem[] {
    while (this.stack.length > 1) {
      const frame = this.stack.pop();
      if (frame === undefined) break;
      const parent = this.top.items;
      const title: TreeItem[] = frame.title === undefined ? [] : [{ kind: "line", text: frame.title, code: false }];
      parent.splice(parent.indexOf(frame), 1, ...title, ...frame.items);
    }
    return this.root.items;
  }
}

/** Notion-flavoured Markdown as a tree of container tags over lines of plain Markdown. */
export function parseNotionTree(md: string): TreeItem[] {
  const builder = new TreeBuilder();
  let fence: string | null = null;
  for (const line of arrowTogglesToTags(md.replace(/\r\n/g, "\n").split("\n"))) {
    const fenced = fence !== null;
    fence = fenceAfter(fence, line);
    builder.line(line, fenced);
  }
  return builder.finish();
}
