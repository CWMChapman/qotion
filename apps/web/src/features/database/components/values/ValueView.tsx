import { type PropertyDefParsed, parseDateValue } from "@tn/core/contracts";
import { dateValueDay, findOption, formatValue, monthName, peopleOf, pickedOptions } from "@tn/core/domain";
import { Checkbox } from "./Checkbox.tsx";
import { FilesView } from "./FilesView.tsx";
import { PersonChip } from "./PersonChip.tsx";
import { PersonList } from "./PersonList.tsx";
import { Pill } from "./Pill.tsx";
import { RelationView } from "./RelationView.tsx";
import { RollupView } from "./RollupView.tsx";
import { StatusPill } from "./StatusPill.tsx";
import "./EditableValue.css";

export type ValueVariant = "cell" | "card" | "peek";

export interface ValueViewProps {
  def: PropertyDefParsed;
  /** The stored value, or the computed value for a computed property. Read through the domain, never trusted as typed. */
  value: unknown;
  zone: string;
  variant?: ValueVariant;
}

const PEOPLE: ReadonlySet<string> = new Set(["person", "created_by", "last_edited_by"]);

/** Read-only rendering of one property value. Renders nothing for an empty or unsupported value. */
export function ValueView({ def, value, zone, variant = "cell" }: ValueViewProps) {
  if (def.type === "select" || def.type === "status") return <OptionValue def={def} value={value} />;
  if (def.type === "multi_select") return <PillList def={def} value={value} />;
  if (def.type === "checkbox") return <Checkbox checked={value === true} label={def.name} />;
  if (def.type === "unknown") return null;
  if (def.type === "rollup") return <RollupView def={def} value={value} zone={zone} card={variant === "card"} />;
  if (def.type === "files" || def.type === "relation") return <LinkedValue type={def.type} value={value} linked={variant !== "card"} />;
  if (PEOPLE.has(def.type)) return <PersonValue type={def.type} value={value} card={variant === "card"} />;
  return <ScalarValueView def={def} value={value} zone={zone} variant={variant} />;
}

function OptionValue({ def, value }: { def: ValueViewProps["def"]; value: unknown }) {
  const option = typeof value === "string" ? findOption(def, value) : undefined;
  if (!option) return null;
  return def.type === "status" ? <StatusPill option={option} /> : <Pill option={option} />;
}

/** Files and linked pages: titles open them, except on a card. */
function LinkedValue({ type, value, linked }: { type: "files" | "relation"; value: unknown; linked: boolean }) {
  return type === "files" ? <FilesView value={value} linked={linked} /> : <RelationView value={value} linked={linked} />;
}

function PillList({ def, value }: { def: ValueViewProps["def"]; value: unknown }) {
  const options = pickedOptions(def, value);
  if (options.length === 0) return null;
  return (
    <span className="pill-list">
      {options.map((o) => (
        <Pill key={o.id} option={o} />
      ))}
    </span>
  );
}

/** An email or phone number; a card keeps its click for opening the row. */
function ContactValue({ scheme, text, linked }: { scheme: "mailto" | "tel"; text: string; linked: boolean }) {
  if (!linked) return <span className="url-text">{text}</span>;
  return (
    <a className="url-text" href={`${scheme}:${text}`} onClick={(e) => e.stopPropagation()}>
      {text}
    </a>
  );
}

/** A person property holds a list; created and edited by name one user. */
function PersonValue({ type, value, card }: { type: string; value: unknown; card: boolean }) {
  if (type === "person") return <PersonList people={peopleOf(value)} card={card} />;
  return typeof value === "string" && value !== "" ? <PersonChip userId={value} /> : null;
}

/** "Nov 16, 2026": a card date keeps the year. */
function cardDate(day: string): string {
  return `${monthName(Number(day.slice(5, 7)) - 1).slice(0, 3)} ${Number(day.slice(8, 10))}, ${day.slice(0, 4)}`;
}

function DateText({ def, value, zone, variant }: Required<ValueViewProps>) {
  const parsed = parseDateValue(value);
  if (!parsed) return null;
  const text = variant === "card" ? cardDate(dateValueDay(parsed, zone)) : formatValue(def, parsed, { zone });
  return text ? <span className="date-text">{text}</span> : null;
}

function ScalarValueView({ def, value, zone, variant }: Required<ValueViewProps>) {
  if (def.type === "date") return <DateText def={def} value={value} zone={zone} variant={variant} />;
  const text = formatValue(def, value, { zone });
  if (!text) return null;
  if (def.type === "created_time" || def.type === "last_edited_time") return <span className="date-text">{text}</span>;
  if (def.type === "url") {
    return (
      <a className="url-text" href={text} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
        {text.replace(/^(https?:\/\/|mailto:)/i, "")}
      </a>
    );
  }
  if (def.type === "email" || def.type === "phone") return <ContactValue scheme={def.type === "email" ? "mailto" : "tel"} text={text} linked={variant !== "card"} />;
  if (def.type === "number" || def.type === "formula") return <span className="number-text">{text}</span>;
  return <span className="text-value">{text}</span>;
}
