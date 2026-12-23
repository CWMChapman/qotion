import type { ReactElement } from "react";
import { Link } from "../../../common/routing/index.ts";
import { useIsMobile } from "../../../common/layout/useIsMobile.ts";
import { IconDatabase, IconPage, IconReset, IconTrash } from "../../../common/ui/index.ts";

const DATE_FORMAT = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

function formatDate(instant: string): string {
  const date = new Date(instant);
  return Number.isNaN(date.getTime()) ? "" : DATE_FORMAT.format(date);
}

interface TrashRowProps {
  title: string;
  place: string;
  trashedAt: string | null;
  isDatabase?: boolean | undefined;
  to: string;
  pending: boolean;
  onRestore: () => void;
  onDelete: () => void;
}

export function TrashRow({ title, place, trashedAt, isDatabase = false, to, pending, onRestore, onDelete }: TrashRowProps): ReactElement {
  const isMobile = useIsMobile();
  return (
    <li className="trash-panel__row">
      <div className="trash-panel__info">
        <span className="trash-panel__name">
          {isDatabase ? <IconDatabase size={16} /> : <IconPage size={16} />}
          <Link className="trash-panel__title" to={to}>
            {title}
          </Link>
        </span>
        <span className="trash-panel__meta">
          {trashedAt === null ? place : `${place} · Trashed ${formatDate(trashedAt)}`}
        </span>
      </div>
      <div className="trash-panel__actions">
        <button
          type="button"
          className="btn-ghost"
          disabled={pending}
          aria-label={`Restore ${title}`}
          onClick={onRestore}
        >
          {isMobile ? <IconReset size={20} /> : "Restore"}
        </button>
        <button
          type="button"
          className="btn-ghost trash-panel__danger-text"
          disabled={pending}
          aria-label={`Delete forever ${title}`}
          onClick={onDelete}
        >
          {isMobile ? <IconTrash size={20} /> : "Delete forever"}
        </button>
      </div>
    </li>
  );
}
