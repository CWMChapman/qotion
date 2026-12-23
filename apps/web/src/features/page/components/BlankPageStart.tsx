import type { ReactElement } from "react";
import { PageId, type PageDetail } from "@tn/core/contracts";
import { IconTemplates } from "../../../common/ui/index.ts";
import { sidebarStore } from "../../sidebar/index.ts";
import { openTemplates } from "../../templates/index.ts";
import { pageStore } from "../store.ts";
import "./BlankPageStart.css";

/** A page nobody has given anything yet: a template may take its place. Its body is the editor's to judge. */
export function canStartFromTemplate(detail: PageDetail, title: string): boolean {
  const { page, canEdit, isDatabase, hasChildren } = detail;
  // The sidebar's tree leaves out teams the user has not joined; the server's answer does not.
  if (hasChildren !== false) return false;
  if (!canEdit || isDatabase === true || page.isTemplate === true || page.trashedAt != null) return false;
  if (page.parentType !== "team" && page.parentType !== "page") return false;
  if (title !== "" || page.icon !== null || page.cover != null) return false;
  return !Object.values(sidebarStore.getState().pages).some((other) => other.parentPageId === page.id);
}

/** "Templates" under the first line of a blank page, gone with the first character. */
export function BlankPageStart({ detail, bodyIsBlank }: { detail: PageDetail; bodyIsBlank: () => boolean }): ReactElement {
  const { id, teamId, parentPageId } = detail.page;
  const isBlank = (): boolean => {
    const now = pageStore.getState();
    return now.detail?.page.id === id && canStartFromTemplate(now.detail, now.draftTitle ?? now.detail.page.title) && bodyIsBlank();
  };
  return (
    <button type="button" className="blank-page-start" onClick={() => openTemplates({ pageId: PageId.parse(id), teamId, parentPageId, isBlank })}>
      <IconTemplates size={16} />
      Start from a template
    </button>
  );
}
