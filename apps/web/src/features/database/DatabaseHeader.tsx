import { useEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from "react";
import type { CollectionId } from "@tn/core/contracts";
import { useDocumentTitle } from "../../common/routing/index.ts";
import { DatabaseDescription } from "./DatabaseDescription.tsx";
import { DatabaseIcon } from "./DatabaseIcon.tsx";
import { DatabaseMenu } from "./DatabaseMenu.tsx";
import { saveDescription } from "./description.ts";
import { databaseActions } from "./store.ts";
import "./DatabaseHeader.css";

/** Page-level chrome the host page supplies (the database feature cannot import the page feature). */
export interface DatabaseChrome {
  /** Comments, favorite and the page "…" menu; replaces the database's own menu. */
  actions?: ReactNode;
  icon?: string | null;
  /** Absent means the icon cannot be changed here. */
  onIconChange?: (icon: string | null) => void;
  /** "Add cover"; absent while the page has one or where covers cannot be changed. */
  onAddCover?: () => void;
}

export interface DatabaseHeaderProps {
  collectionId: CollectionId;
  title: string;
  description: string;
  /** "Hide description" is on for this database, for everyone. */
  descriptionHidden?: boolean;
  disabled?: boolean;
  onTitleChange?: (title: string) => void;
  chrome?: DatabaseChrome;
}

/** Grows the title with its text, and focuses an empty one when a database opens. */
function useTitleField(collectionId: CollectionId, title: string, editable: boolean) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const focused = useRef<CollectionId | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, [title]);

  useEffect(() => {
    // The loading header is not editable yet: wait, so a new database still gets its title focused.
    if (!editable || focused.current === collectionId) return;
    focused.current = collectionId;
    if (title === "") ref.current?.focus();
  }, [collectionId, title, editable]);

  return ref;
}

interface DescriptionToggle {
  hidden: boolean;
  /** The database's own menu offers it on mobile, so the header button is desktop-only. */
  inMenu: boolean;
  onToggle: () => void;
}

interface DescriptionControlsProps {
  onAdd?: () => void;
  toggle?: DescriptionToggle;
}

/** "Add description", or "Hide description" / "Show description" once there is text. */
function DescriptionControls({ onAdd, toggle }: DescriptionControlsProps) {
  return (
    <>
      {onAdd !== undefined && (
        <button type="button" className="db-header-control" onClick={onAdd}>
          Add description
        </button>
      )}
      {toggle !== undefined && (
        <button
          type="button"
          className={`db-header-control${toggle.inMenu ? " db-header-control--in-menu" : ""}`}
          onClick={toggle.onToggle}
        >
          {toggle.hidden ? "Show description" : "Hide description"}
        </button>
      )}
    </>
  );
}

interface IconAndHintsProps {
  chrome?: DatabaseChrome;
  disabled: boolean;
  description: DescriptionControlsProps;
}

function AddCoverButton({ onAdd }: { onAdd?: (() => void) | undefined }) {
  if (onAdd === undefined) return null;
  return (
    <button type="button" className="db-header-control" onClick={onAdd}>
      Add cover
    </button>
  );
}

/** The hover-only description controls and the icon above the title. */
function IconAndHints({ chrome, disabled, description }: IconAndHintsProps) {
  const icon = chrome?.icon ?? null;
  const onIconChange = disabled ? undefined : chrome?.onIconChange;
  return (
    <>
      <div className="db-header-controls">
        {onIconChange !== undefined && icon === null && <DatabaseIcon icon={null} onChange={onIconChange} />}
        <AddCoverButton onAdd={disabled ? undefined : chrome?.onAddCover} />
        {!disabled && <DescriptionControls {...description} />}
      </div>
      {icon !== null &&
        (onIconChange !== undefined ? (
          <DatabaseIcon icon={icon} onChange={onIconChange} />
        ) : (
          <span className="db-header-icon">{icon}</span>
        ))}
    </>
  );
}

interface TitleFieldProps {
  fieldRef: Ref<HTMLTextAreaElement>;
  title: string;
  disabled: boolean;
  onTitleChange?: (title: string) => void;
}

function TitleField({ fieldRef, title, disabled, onTitleChange }: TitleFieldProps) {
  if (onTitleChange === undefined) return <h1 className="db-title">{title}</h1>;
  return (
    <textarea
      ref={fieldRef}
      className="db-title"
      rows={1}
      value={title}
      placeholder="Untitled"
      aria-label="Page title"
      readOnly={disabled}
      onChange={(event) => onTitleChange(event.target.value.replace(/\n/g, ""))}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter") event.preventDefault();
      }}
    />
  );
}

/** Rename focuses and selects the title field; a fixed title has nothing to rename. */
function renameFor(ref: RefObject<HTMLTextAreaElement | null>, onTitleChange: unknown): (() => void) | undefined {
  if (onTitleChange === undefined) return undefined;
  return () => {
    ref.current?.focus();
    ref.current?.select();
  };
}

interface DescriptionLineProps {
  collectionId: CollectionId;
  value: string;
  unsaved: boolean;
  disabled: boolean;
  adding: boolean;
  onSave: (next: string) => void;
  onDone: () => void;
}

function DescriptionLine({ collectionId, value, unsaved, disabled, adding, onSave, onDone }: DescriptionLineProps) {
  if (disabled) return <p className="db-desc">{value}</p>;
  return (
    <DatabaseDescription
      key={collectionId}
      value={value}
      unsaved={unsaved}
      autoFocus={adding}
      onSave={onSave}
      onDone={onDone}
    />
  );
}

/** Holds the typed description until it is saved, so it stays on screen during the save and after a failed one. */
function usePendingDescription(collectionId: CollectionId) {
  const [pending, setPending] = useState<{ id: CollectionId; text: string } | null>(null);
  const text = pending?.id === collectionId ? pending.text : null;
  const save = (next: string) => {
    const mine = { id: collectionId, text: next };
    setPending(mine);
    void saveDescription(collectionId, next).then((ok) => {
      // A newer edit replaces `mine` and stays pending.
      if (ok) setPending((current) => (current === mine ? null : current));
    });
  };
  return { text, save };
}

interface DescriptionState {
  collectionId: CollectionId;
  description: string;
  hidden: boolean;
  inMenu: boolean;
}

/** What is on screen under the title, and which controls go above it. */
function useDescription({ collectionId, description, hidden, inMenu }: DescriptionState) {
  const [adding, setAdding] = useState(false);
  const pending = usePendingDescription(collectionId);
  const hasText = description !== "" || pending.text !== null;
  const shown = !hidden && (hasText || adding);
  const setHidden = (next: boolean) => databaseActions.setDescriptionHidden(collectionId, next);
  const add = () => {
    setHidden(false);
    setAdding(true);
  };
  // Nothing to hide or show while there is no text: "Add description" covers that case.
  const controls: DescriptionControlsProps = {
    onAdd: shown || hasText ? undefined : add,
    toggle: hasText ? { hidden, inMenu, onToggle: () => setHidden(!hidden) } : undefined,
  };
  return { shown, adding, pending, controls, done: () => setAdding(false) };
}

/** The browser tab reads as this database while its full page is open. */
function useTabTitle(icon: string | null, title: string) {
  useDocumentTitle(`${icon === null ? "" : `${icon} `}${title || "Untitled"}`);
}

/** Icon, title, description and page actions above a full-page database. */
export function DatabaseHeader({ collectionId, title, description, descriptionHidden = false, disabled = false, onTitleChange, chrome }: DatabaseHeaderProps) {
  const titleRef = useTitleField(collectionId, title, !disabled && onTitleChange !== undefined);
  useTabTitle(chrome?.icon ?? null, title);
  const line = useDescription({ collectionId, description, hidden: descriptionHidden, inMenu: chrome?.actions === undefined });

  return (
    <div className="db-header page-pad">
      <IconAndHints chrome={chrome} disabled={disabled} description={line.controls} />
      <div className="db-header-row">
        <TitleField fieldRef={titleRef} title={title} disabled={disabled} onTitleChange={onTitleChange} />
        <div className="db-header-actions">
          {chrome?.actions ?? (
            <DatabaseMenu collectionId={collectionId} disabled={disabled} onRename={renameFor(titleRef, onTitleChange)} />
          )}
        </div>
      </div>
      {line.shown && (
        <DescriptionLine
          collectionId={collectionId}
          value={line.pending.text ?? description}
          unsaved={line.pending.text !== null}
          disabled={disabled}
          adding={line.adding}
          onSave={line.pending.save}
          onDone={line.done}
        />
      )}
    </div>
  );
}
