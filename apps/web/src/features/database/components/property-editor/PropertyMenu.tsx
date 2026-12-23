import { type ReactNode, useState } from "react";
import { createPortal } from "react-dom";
import type { PropertyDef, PropertyId } from "@tn/core/contracts";
import {
  ConfirmDialog,
  IconArrowDown,
  IconArrowRight,
  IconArrowUp,
  IconChevronLeft,
  IconCompose,
  IconCopy,
  IconFilter,
  IconTrash,
  Menu,
  MenuItem,
  MenuSeparator,
  Popover,
  PropIcon,
  Sheet,
} from "../../../../common/ui/index.ts";
import { useIsMobile } from "../../../../common/layout/useIsMobile.ts";
import { databaseActions, databaseSelectors, type DbRef } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import { PropertyEditor } from "./PropertyEditor.tsx";
import { RelationTargetNote } from "./RelationConfig.tsx";
import { DUPLICATE_NAME_TEXT, deletePropertyWithUndo, duplicateProperty, filterBy, hideColumn, insertProperty, nameTaken } from "./propertyOps.ts";
import "./PropertyEditor.css";

export interface PropertyMenuProps {
  dbRef: DbRef;
  propertyId: PropertyId;
  anchor: HTMLElement | null;
  /** The column header offers sort, filter, insert and duplicate on top of what a row page label offers. */
  variant: "header" | "row";
  onClose: () => void;
}

type Mode = "menu" | "edit" | "delete";

/** The menu of one property: rename, edit, view actions and delete. The title property cannot be hidden or deleted. */
export function PropertyMenu({ dbRef, propertyId, anchor, variant, onClose }: PropertyMenuProps) {
  const def = useDatabase((s) => databaseSelectors.properties(s, dbRef.collectionId).find((d) => d.id === propertyId));
  const [mode, setMode] = useState<Mode>("menu");
  const mobile = useIsMobile();
  if (def === undefined) return null;
  if (mode === "delete") {
    return createPortal(
      // Portals bubble through the React tree: keep the dialog's events from the header that opened it.
      <div onClick={(e) => e.stopPropagation()}>
        <ConfirmDialog
          title="Delete property?"
          description={`"${def.name}" and its values will be removed from every page in this database.`}
          confirmLabel="Delete"
          danger
          onCancel={onClose}
          onConfirm={() => {
            deletePropertyWithUndo(dbRef, def);
            onClose();
          }}
        />
      </div>,
      document.body,
    );
  }
  if (mode === "edit") {
    const editor = <PropertyEditor dbRef={dbRef} propertyId={def.id} onDelete={() => setMode("delete")} />;
    if (mobile) return <EditSheet onClose={onClose}>{editor}</EditSheet>;
    return (
      <Popover key="edit" anchor={anchor} onClose={onClose} width={340}>
        {editor}
      </Popover>
    );
  }
  return <MainMenu dbRef={dbRef} def={def} anchor={anchor} variant={variant} onClose={onClose} setMode={setMode} />;
}

/** "Edit property" on a phone: a full screen with Back. */
function EditSheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const back = (
    <button type="button" className="sheet__button" aria-label="Back" onClick={onClose}>
      <IconChevronLeft />
    </button>
  );
  return (
    <Sheet open variant="full" title="Edit property" start={back} onClose={onClose}>
      {children}
    </Sheet>
  );
}

interface MainMenuProps {
  dbRef: DbRef;
  def: PropertyDef;
  anchor: HTMLElement | null;
  variant: PropertyMenuProps["variant"];
  onClose: () => void;
  setMode: (mode: Mode) => void;
}

/** Returns true when `next` differs from the last value it accepted, and remembers it. */
function changeTracker(initial: string): (next: string) => boolean {
  let last = initial;
  return (next) => {
    if (next === last) return false;
    last = next;
    return true;
  };
}

function MainMenu({ dbRef, def, anchor, variant, onClose, setMode }: MainMenuProps) {
  const [name, setName] = useState(def.name);
  // Blur and every exit path both call rename; the store may not have re-rendered in between.
  const [isNewName] = useState(() => changeTracker(def.name));
  const defs = useDatabase((s) => databaseSelectors.properties(s, dbRef.collectionId));
  // Changing only the case of its own name is fine.
  const taken = name.trim().toLowerCase() !== def.name.toLowerCase() && nameTaken(name, defs, def.id);
  const rename = () => {
    const next = name.trim();
    if (next === "" || taken || !isNewName(next)) return;
    void databaseActions.updateProperty(def.id, { name: next, type: def.type, config: def.config }).catch(() => undefined);
  };
  const close = () => {
    rename();
    onClose();
  };
  const run = (action: () => void) => () => {
    rename();
    action();
    onClose();
  };
  return (
    <Popover key="menu" anchor={anchor} onClose={close} width={240}>
      <div className="prop-menu__name">
        <PropIcon type={def.type} size={16} />
        <input
          autoFocus
          className="prop-menu__rename"
          aria-label="Rename property"
          enterKeyHint="done"
          aria-invalid={taken}
          maxLength={100}
          value={name}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setName(e.target.value)}
          onBlur={rename}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter" && !taken) close();
            if (e.key === "ArrowDown") {
              e.preventDefault();
              e.currentTarget.closest(".popover")?.querySelector<HTMLElement>("[role='menuitem']")?.focus();
            }
          }}
        />
      </div>
      {taken && (
        <div role="alert" className="prop-menu__error">
          {DUPLICATE_NAME_TEXT}
        </div>
      )}
      {def.type === "relation" && <RelationTargetNote def={def} />}
      <Menu>
        <MenuItem
          onSelect={() => {
            rename();
            // The edit popover returns focus to whatever is focused when it opens; this item is about to unmount.
            anchor?.focus();
            setMode("edit");
          }}
        >
          <IconCompose size={16} /> Edit property
        </MenuItem>
        <MenuSeparator />
        {variant === "header" && <ViewActions dbRef={dbRef} def={def} run={run} />}
        {variant === "header" && def.type !== "title" && (
          <MenuItem onSelect={run(() => hideColumn(dbRef, def.id))}>
            <EyeOff /> Hide
          </MenuItem>
        )}
        {variant === "header" && <InsertActions dbRef={dbRef} def={def} run={run} />}
        {def.type !== "title" && (
          <>
            <MenuItem onSelect={run(() => void duplicateProperty(dbRef, def))}>
              <IconCopy /> Duplicate property
            </MenuItem>
            <MenuItem
              danger
              onSelect={() => {
                rename();
                setMode("delete");
              }}
            >
              <IconTrash size={16} /> Delete property
            </MenuItem>
          </>
        )}
      </Menu>
    </Popover>
  );
}

function EyeOff() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
      <path d="M2.5 10S5 4.8 10 4.8 17.5 10 17.5 10 15 15.2 10 15.2 2.5 10 2.5 10z" />
      <circle cx="10" cy="10" r="2.2" />
      <path d="M3.5 16.5 16.5 3.5" />
    </svg>
  );
}

interface ActionsProps {
  dbRef: DbRef;
  def: PropertyDef;
  run: (action: () => void) => () => void;
}

function ViewActions({ dbRef, def, run }: ActionsProps) {
  const sort = (direction: "ascending" | "descending") =>
    run(() => databaseActions.updateView(dbRef.viewId, (v) => ({ ...v, sorts: [{ propertyId: def.id, direction }] })));
  return (
    <>
      <MenuItem onSelect={sort("ascending")}>
        <IconArrowUp /> Sort ascending
      </MenuItem>
      <MenuItem onSelect={sort("descending")}>
        <IconArrowDown /> Sort descending
      </MenuItem>
      <MenuItem onSelect={run(() => filterBy(dbRef, def))}>
        <IconFilter size={16} /> Filter
      </MenuItem>
    </>
  );
}

function InsertActions({ dbRef, def, run }: ActionsProps) {
  return (
    <>
      <MenuItem onSelect={run(() => void insertProperty(dbRef, def.id, 0))}>
        <IconArrowRight className="prop-menu__flip" /> Insert left
      </MenuItem>
      <MenuItem onSelect={run(() => void insertProperty(dbRef, def.id, 1))}>
        <IconArrowRight /> Insert right
      </MenuItem>
    </>
  );
}
