import { useEffect, useState } from "react";
import type { PageId, TemplateSummary } from "@tn/core/contracts";
import { navigate, pagePath } from "../../../../common/routing/index.ts";
import { ConfirmDialog, IconChevronDown, useAnchor } from "../../../../common/ui/index.ts";
import { useAccountStore } from "../../../account/index.ts";
import type { DbRef } from "../../selectors.ts";
import { databaseActions } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import { TemplatesMenu, templateName } from "./TemplatesMenu.tsx";
import "./NewButton.css";

export interface NewButtonProps {
  dbRef: DbRef;
  disabled: boolean;
  /** The user cannot edit the page: no "New", no caret. */
  readOnly?: boolean;
  /** Absent = the default template, `null` = Empty. */
  onNew: (templateId?: PageId | null) => void;
}

/** A template opens as a full page: its banner and values live there. */
function useOpenTemplate(from: DbRef): (templateId: PageId) => void {
  const current = useAccountStore((s) => s.current);
  const workspace = useAccountStore((s) => s.workspace);
  return (templateId) => {
    if (current !== null && workspace !== null) {
      // `v` lets the banner's link come back to this view.
      navigate(pagePath({ n: String(current.index), slug: workspace.workspace.slug }, templateId, { v: from.viewId }));
    }
  };
}

/** The split button: "New" and the caret with the database's templates. */
export function NewButton({ dbRef, disabled, readOnly = false, onNew }: NewButtonProps) {
  const menu = useAnchor();
  const [deleting, setDeleting] = useState<TemplateSummary | null>(null);
  const bound = useDatabase((s) => s.scope !== null);
  const open = useOpenTemplate(dbRef);
  const { collectionId } = dbRef;
  useEffect(() => {
    if (bound) void databaseActions.loadTemplates(collectionId);
  }, [bound, collectionId]);

  const create = () => {
    void databaseActions.createTemplate(collectionId).then((id) => {
      if (id !== null) open(id);
    });
  };

  if (readOnly) return null;
  return (
    <>
      <span className="new-btn">
        <button type="button" className="new-main" onClick={() => onNew()} disabled={disabled}>
          New
        </button>
        <button
          type="button"
          className="new-caret"
          aria-label="New page options"
          aria-haspopup="menu"
          aria-expanded={menu.isOpen}
          disabled={disabled}
          onClick={(e) => {
            if (!menu.isOpen) void databaseActions.loadTemplates(collectionId);
            menu.toggle(e);
          }}
        >
          <IconChevronDown size={14} />
        </button>
      </span>
      {menu.isOpen && (
        <TemplatesMenu dbRef={dbRef} anchor={menu.anchor} onClose={menu.close} onPick={onNew} onEdit={open} onCreate={create} onDelete={setDeleting} />
      )}
      {deleting !== null && (
        <ConfirmDialog
          title="Delete template?"
          description={`“${templateName(deleting)}” will be permanently deleted.`}
          confirmLabel="Delete template"
          danger
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            setDeleting(null);
            void databaseActions.deleteTemplate(collectionId, deleting.id);
          }}
        />
      )}
    </>
  );
}
