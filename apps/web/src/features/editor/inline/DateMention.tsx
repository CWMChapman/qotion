import { createReactInlineContentSpec } from "@blocknote/react";
import { formatDate, resolveRelative } from "@tn/core/domain";
import type { ReactElement } from "react";
import "./DateMention.css";

const RELATIVE = [
  ["today", "Today"],
  ["tomorrow", "Tomorrow"],
  ["yesterday", "Yesterday"],
] as const;

/** "@Today", "@Tomorrow", "@Yesterday" by the reader's own day, else the full date. */
export function dateMentionLabel(date: string, now: Date, zone: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "@date";
  const relative = RELATIVE.find(([token]) => resolveRelative(token, { now, zone }) === date);
  return `@${relative?.[1] ?? formatDate({ start: date }, { zone })}`;
}

export function DateMentionText({ date }: { date: string }): ReactElement {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const now = new Date();
  return (
    <time className="date-mention" dateTime={date}>
      {dateMentionLabel(date, now, zone)}
    </time>
  );
}

export const DateMention = createReactInlineContentSpec(
  { type: "dateMention", propSchema: { date: { default: "" } }, content: "none" },
  { render: (props): ReactElement => <DateMentionText date={props.inlineContent.props.date} /> },
);
