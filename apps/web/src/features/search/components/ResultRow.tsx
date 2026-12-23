import type { ReactElement, ReactNode } from "react";
import { useIsMobile } from "../../../common/layout/useIsMobile.ts";
import { IconDatabase, IconPage } from "../../../common/ui/index.ts";
import { Snippet } from "./Snippet.tsx";
import { TitleText } from "./TitleText.tsx";

export interface ResultRowProps {
  id?: string;
  title: string;
  /** The query this result answers; its terms are marked in the title. */
  markQuery: string;
  parentTitle?: string | null;
  icon?: string | null;
  isDatabase?: boolean;
  snippet?: string | null;
  updatedAt?: string;
  active: boolean;
  onHover?: () => void;
  onSelect(): void;
}

function formatDate(iso: string | undefined): string | null {
  if (iso === undefined) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function RowIcon({ icon, isDatabase }: { icon: string | null; isDatabase: boolean }): ReactElement {
  const emoji: ReactNode = icon === "" ? null : icon;
  const kind = isDatabase ? "database" : "page";
  return (
    <span className="search-hit__icon" data-icon={emoji === null ? kind : "emoji"}>
      {emoji ?? (isDatabase ? <IconDatabase size={18} /> : <IconPage size={18} />)}
    </span>
  );
}

interface RowHeadProps {
  title: string;
  markQuery: string;
  parent: string | null;
  date: string | null;
}

/** On a phone the parent and date get a line of their own under the title. */
function RowHead({ title, markQuery, parent, date }: RowHeadProps): ReactElement {
  const isMobile = useIsMobile();
  if (!isMobile) {
    return (
      <span className="search-hit__top">
        <span className="search-hit__title"><TitleText text={title} query={markQuery} /></span>
        {parent !== null && <span className="search-hit__parent">{parent}</span>}
      </span>
    );
  }
  return (
    <>
      <span className="search-hit__title"><TitleText text={title} query={markQuery} /></span>
      {(parent !== null || date !== null) && (
        <span className="search-hit__sub">
          {parent !== null && <span className="search-hit__parent">{parent}</span>}
          {parent !== null && date !== null && " · "}
          {date}
        </span>
      )}
    </>
  );
}

/** Single search or recent result option button. */
export function ResultRow({
  id,
  title,
  markQuery,
  parentTitle,
  icon = null,
  isDatabase = false,
  snippet,
  updatedAt,
  active,
  onHover,
  onSelect,
}: ResultRowProps): ReactElement {
  const displayTitle = title.trim() === "" ? "Untitled" : title;
  const dateLabel = formatDate(updatedAt);
  const parent = parentTitle === undefined || parentTitle === "" ? null : parentTitle;

  return (
    <button
      id={id}
      type="button"
      role="option"
      tabIndex={-1}
      aria-selected={active}
      className={`search-hit ${active ? "search-hit--active" : ""}`}
      onMouseDown={(e) => e.preventDefault()}
      onMouseEnter={onHover}
      onClick={onSelect}
    >
      <RowIcon icon={icon} isDatabase={isDatabase} />
      <span className="search-hit__body">
        <RowHead title={displayTitle} markQuery={markQuery} parent={parent} date={dateLabel} />
        {snippet !== undefined && snippet !== null && snippet !== "" && <Snippet text={snippet} />}
      </span>
      {dateLabel !== null && <span className="search-hit__meta">{dateLabel}</span>}
    </button>
  );
}
