// Which buttons the touch keyboard bar offers, and which are enabled. No React, no BlockNote.

export type TextStyle = "bold" | "italic" | "underline" | "strike" | "code";

export type BarActionId =
  | TextStyle
  | "link"
  | "insert"
  | "turnInto"
  | "mention"
  | "outdent"
  | "indent"
  | "undo"
  | "redo"
  | "moveUp"
  | "moveDown"
  | "comment"
  | "delete";

export interface BarState {
  /** False when no targeted block holds text (table, file, database). */
  canTurn: boolean;
  /** A non-empty text selection: the format buttons go in front. */
  hasSelection: boolean;
  canIndent: boolean;
  canOutdent: boolean;
  canComment: boolean;
  activeStyles: readonly string[];
}

export interface BarAction {
  id: BarActionId;
  label: string;
  glyph: string;
  disabled: boolean;
  /** Only for toggles; undefined for plain buttons. */
  pressed: boolean | undefined;
}

const FORMAT: ReadonlyArray<readonly [TextStyle | "link", string, string]> = [
  ["bold", "Bold", "B"],
  ["italic", "Italic", "I"],
  ["underline", "Underline", "U"],
  ["strike", "Strikethrough", "S"],
  ["code", "Code", "<>"],
  ["link", "Link", "Link"],
];

const BLOCK: ReadonlyArray<readonly [BarActionId, string, string]> = [
  ["insert", "Insert block", "+"],
  ["turnInto", "Turn into", "Aa"],
  ["mention", "Mention", "@"],
  ["outdent", "Outdent", "⇤"],
  ["indent", "Indent", "⇥"],
  ["undo", "Undo", "↶"],
  ["redo", "Redo", "↷"],
  ["moveUp", "Move up", "↑"],
  ["moveDown", "Move down", "↓"],
  ["comment", "Comment", "❝"],
  ["delete", "Delete block", "✕"],
];

export function barActions(state: BarState): BarAction[] {
  const format = state.hasSelection
    ? FORMAT.map(([id, label, glyph]) => ({
        id,
        label,
        glyph,
        disabled: false,
        pressed: id === "link" ? undefined : state.activeStyles.includes(id),
      }))
    : [];
  const block = BLOCK.filter(([id]) => id !== "comment" || state.canComment).map(([id, label, glyph]) => ({
    id,
    label,
    glyph,
    disabled: (id === "turnInto" && !state.canTurn) || (id === "indent" && !state.canIndent) || (id === "outdent" && !state.canOutdent),
    pressed: undefined,
  }));
  return [...format, ...block];
}

/** A typed address without a scheme means a web address. */
export function normalizeUrl(input: string): string {
  const url = input.trim();
  if (url === "" || url.startsWith("/") || url.startsWith("#") || /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(url)) return url;
  return `https://${url}`;
}
