// The items of the Cmd/Ctrl+/ block menu and its search. No React, no BlockNote.
import { BLOCK_LABELS } from "./blocks/database-view/slashItems.ts";
import type { TurnUpdate } from "./turnInto.ts";

export type CommandSection = "turn" | "text" | "background" | "action" | "comment";

export type CommandAction =
  | ({ kind: "turn" } & TurnUpdate)
  | { kind: "color"; prop: "textColor" | "backgroundColor"; value: string }
  | { kind: "editIcon" | "link" | "duplicate" | "moveTo" | "delete" | "comment" };

export interface BlockCommand {
  id: string;
  section: CommandSection;
  /** Name in the flat search list. */
  label: string;
  /** Name in a submenu, under its heading. */
  short: string;
  aliases: readonly string[];
  action: CommandAction;
}

export const SECTION_TITLES: Partial<Record<CommandSection, string>> = {
  turn: "Turn into",
  text: "Text color",
  background: "Background color",
};

function turn(id: string, label: string, { aliases = [], type, props }: TurnUpdate & { aliases?: string[] }): BlockCommand {
  return { id, section: "turn", label, short: label, aliases, action: { kind: "turn", type, props } };
}

const heading = (level: 1 | 2 | 3, label: string, toggle: boolean): BlockCommand =>
  turn(`${toggle ? "toggle-" : ""}h${level}`, label, { aliases: [`h${level}`], type: "heading", props: { level, isToggleable: toggle } });

/** Notion's order; page, equation and the other types the schema lacks are left out. */
export const TURN_COMMANDS: readonly BlockCommand[] = [
  turn("text", BLOCK_LABELS.paragraph, { type: "paragraph", aliases: ["paragraph", "plain"] }),
  heading(1, BLOCK_LABELS.heading, false),
  heading(2, BLOCK_LABELS.heading_2, false),
  heading(3, BLOCK_LABELS.heading_3, false),
  turn("bullet", BLOCK_LABELS.bullet_list, { type: "bulletListItem", aliases: ["bullet", "ul"] }),
  turn("numbered", BLOCK_LABELS.numbered_list, { type: "numberedListItem", aliases: ["ol"] }),
  turn("todo", BLOCK_LABELS.check_list, { type: "checkListItem", aliases: ["todo", "to do", "checkbox"] }),
  turn("toggle", BLOCK_LABELS.toggle_list, { type: "toggleListItem" }),
  turn("code", BLOCK_LABELS.code_block, { type: "codeBlock", aliases: ["code block"] }),
  turn("quote", BLOCK_LABELS.quote, { type: "quote" }),
  turn("callout", "Callout", { type: "callout", aliases: ["aside"] }),
  heading(1, "Toggle heading 1", true),
  heading(2, "Toggle heading 2", true),
  heading(3, "Toggle heading 3", true),
];

const COLORS = ["default", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;

function colors(section: "text" | "background"): BlockCommand[] {
  return COLORS.map((value) => {
    const short = value.charAt(0).toUpperCase() + value.slice(1);
    return {
      id: `${section}-${value}`,
      section,
      label: `${short} ${section}`,
      short,
      aliases: [],
      action: { kind: "color", prop: section === "text" ? "textColor" : "backgroundColor", value },
    };
  });
}

function action(kind: "editIcon" | "link" | "duplicate" | "moveTo" | "delete" | "comment", label: string, aliases: string[]): BlockCommand {
  return { id: kind, section: kind === "comment" ? "comment" : "action", label, short: label, aliases, action: { kind } };
}

const ALL: readonly BlockCommand[] = [
  ...TURN_COMMANDS,
  ...colors("text"),
  ...colors("background"),
  action("editIcon", "Edit icon", ["icon", "emoji"]),
  action("link", "Copy link to block", ["link"]),
  action("duplicate", "Duplicate", ["copy"]),
  action("moveTo", "Move to", ["move", "mv"]),
  action("delete", "Delete", ["remove"]),
  action("comment", "Comment", []),
];

export interface CommandContext {
  canTurn: boolean;
  canColor: boolean;
  canComment: boolean;
  /** The host offers "Move to". */
  canMove?: boolean;
  /** The target is one callout. */
  canEditIcon?: boolean;
  /** The target is more than one block: no comment, and the link item copies them all. */
  several?: boolean;
}

export function availableCommands({ canTurn, canColor, canComment, canMove = false, canEditIcon = false, several = false }: CommandContext): BlockCommand[] {
  const offered = ALL.filter(({ id, section }) => {
    if (id === "moveTo") return canMove;
    if (id === "editIcon") return canEditIcon;
    if (section === "turn") return canTurn;
    if (section === "text" || section === "background") return canColor;
    return section !== "comment" || (canComment && !several);
  });
  const all = "Copy links to all";
  return several ? offered.map((command) => (command.id === "link" ? { ...command, label: all, short: all } : command)) : offered;
}

/** Matches on label and aliases, case-insensitive; names that start with the query come first. */
export function filterCommands(commands: readonly BlockCommand[], query: string): BlockCommand[] {
  const wanted = query.trim().toLowerCase();
  if (wanted === "") return [...commands];
  const names = (command: BlockCommand): string[] => [command.label.toLowerCase(), ...command.aliases];
  const starts = commands.filter((command) => names(command).some((name) => name.startsWith(wanted)));
  const within = commands.filter((command) => !starts.includes(command) && names(command).some((name) => name.includes(wanted)));
  return [...starts, ...within];
}

/** The turn-into item that describes this block, if any. */
export function currentTurn(block: { type: string; props: object }): BlockCommand | undefined {
  const props: Record<string, unknown> = { ...block.props };
  return TURN_COMMANDS.find(
    ({ action: { ...a } }) =>
      a.kind === "turn" && a.type === block.type && Object.entries(a.props ?? {}).every(([key, value]) => (props[key] ?? false) === value),
  );
}
