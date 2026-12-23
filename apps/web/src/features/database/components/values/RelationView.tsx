import { type RelatedRef, type RowId } from "@tn/core/contracts";
import { relatedOf } from "@tn/core/domain";
import { useSyncExternalStore } from "react";
import { activeWorkspace, navigate, pagePath } from "../../../../common/routing/index.ts";
import { IconPage } from "../../../../common/ui/index.ts";
import { relatedRef, relatedVersion, subscribeRelated } from "../../relatedRefs.ts";
import "./Relation.css";

/** Where a click on a linked page goes: the peek when its database is the page on screen, else the page. */
function linkTo(ref: RelatedRef): string | null {
  const workspace = activeWorkspace();
  if (workspace === null) return null;
  if (!window.location.pathname.includes(`/p/${ref.collectionId}`)) return pagePath(workspace, ref.id);
  const view = new URLSearchParams(window.location.search).get("v");
  return pagePath(workspace, ref.collectionId, { ...(view === null ? {} : { v: view }), peek: ref.id });
}

export function RelatedTitle({ item }: { item: RelatedRef }) {
  return (
    <>
      <span className="relation-icon" aria-hidden>
        {item.icon ?? <IconPage size={14} />}
      </span>
      <span className="relation-title">{item.title || "Untitled"}</span>
    </>
  );
}

function RelationLink({ item, linked }: { item: RelatedRef; linked: boolean }) {
  const to = linked ? linkTo(item) : null;
  if (to === null) {
    return (
      <span className="relation-item">
        <RelatedTitle item={item} />
      </span>
    );
  }
  return (
    <a
      className="relation-item"
      href={to}
      onClick={(e) => {
        e.stopPropagation();
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        navigate(to);
      }}
    >
      <RelatedTitle item={item} />
    </a>
  );
}

export const noAccessText = (n: number): string => `${n} ${n === 1 ? "page" : "pages"} you can't access`;

/** The pages a relation value links. `linked` makes each title open its page (not on a card). */
export function RelationView({ value, linked }: { value: unknown; linked: boolean }) {
  useSyncExternalStore(subscribeRelated, relatedVersion);
  const ids: readonly RowId[] = relatedOf(value);
  if (ids.length === 0) return null;
  const known = ids.flatMap((id) => relatedRef(id) ?? []);
  const hidden = ids.length - known.length;
  return (
    <span className="relation-list">
      {known.map((item) => (
        <RelationLink key={item.id} item={item} linked={linked} />
      ))}
      {hidden > 0 && <span className="relation-hidden">{noAccessText(hidden)}</span>}
    </span>
  );
}
