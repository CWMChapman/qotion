import { useState, type ReactElement } from "react";
import type { PageCover as Cover, PageId } from "@tn/core/contracts";
import { useIsMobile } from "../../../common/layout/useIsMobile.ts";
import { CoverImage, Menu, MenuItem, Popover } from "../../../common/ui/index.ts";
import { CoverPicker } from "./CoverPicker.tsx";
import { useCoverReposition, type CoverReposition } from "./useCoverReposition.ts";
import "./PageCover.css";

export interface PageCoverProps {
  pageId: PageId;
  cover: Cover;
  /** False for viewers and trashed pages: the cover has no controls. */
  canEdit: boolean;
  onChange: (cover: Cover | null) => void;
}

type Open = { kind: "menu" | "picker"; anchor: HTMLElement } | null;

function RepositionBar({ reposition }: { reposition: CoverReposition }): ReactElement {
  return (
    <>
      <span className="page-cover__hint">Drag image to reposition</span>
      <div className="page-cover__actions page-cover__actions--shown">
        <button type="button" className="page-cover__button" onClick={reposition.save}>
          Save position
        </button>
        <button type="button" className="page-cover__button" onClick={reposition.cancel}>
          Cancel
        </button>
      </div>
    </>
  );
}

interface ControlsProps {
  mobile: boolean;
  isImage: boolean;
  isOpen: boolean;
  onOpen: (open: Open) => void;
  onReposition: () => void;
}

/** Hover buttons on a desktop; on a phone the whole cover is the button. */
function CoverControls({ mobile, isImage, isOpen, onOpen, onReposition }: ControlsProps): ReactElement {
  if (mobile) {
    return <button type="button" className="page-cover__tap" aria-label="Cover options" onClick={(event) => onOpen({ kind: "menu", anchor: event.currentTarget })} />;
  }
  return (
    <div className={`page-cover__actions${isOpen ? " page-cover__actions--shown" : ""}`}>
      <button type="button" className="page-cover__button" onClick={(event) => onOpen({ kind: "picker", anchor: event.currentTarget })}>
        Change cover
      </button>
      {isImage && (
        <button type="button" className="page-cover__button" onClick={onReposition}>
          Reposition
        </button>
      )}
    </div>
  );
}

interface CoverMenuProps {
  anchor: HTMLElement;
  isImage: boolean;
  onOpen: (open: Open) => void;
  onReposition: () => void;
  onRemove: () => void;
}

/** The phone's action sheet for a tapped cover. */
function CoverMenu({ anchor, isImage, onOpen, onReposition, onRemove }: CoverMenuProps): ReactElement {
  const run = (action: () => void) => (): void => {
    onOpen(null);
    action();
  };
  return (
    <Popover anchor={anchor} onClose={() => onOpen(null)}>
      <Menu>
        <MenuItem onSelect={() => onOpen({ kind: "picker", anchor })}>Change cover</MenuItem>
        {isImage && <MenuItem onSelect={run(onReposition)}>Reposition</MenuItem>}
        <MenuItem onSelect={run(onRemove)}>Remove</MenuItem>
      </Menu>
    </Popover>
  );
}

/** The draggable image box; keys work as soon as repositioning starts. */
function CoverSurface({ cover, reposition, moving }: { cover: Cover; reposition: CoverReposition; moving: boolean }): ReactElement {
  if (!moving) {
    return (
      <div className="page-cover__surface">
        <CoverImage cover={cover} />
      </div>
    );
  }
  return (
    <div className="page-cover__surface" tabIndex={0} aria-label="Cover position" ref={focusOnce} {...reposition.surface}>
      <CoverImage cover={cover} positionY={reposition.draft ?? undefined} />
    </div>
  );
}

interface IdleProps extends Omit<PageCoverProps, "canEdit"> {
  reposition: CoverReposition;
}

/** The controls and what they open; mounted only for an editor who is not repositioning. */
function CoverIdle({ pageId, cover, onChange, reposition }: IdleProps): ReactElement {
  const mobile = useIsMobile();
  const [open, setOpen] = useState<Open>(null);
  const isImage = cover.kind !== "gallery";
  return (
    <>
      <CoverControls mobile={mobile} isImage={isImage} isOpen={open !== null} onOpen={setOpen} onReposition={reposition.start} />
      {open?.kind === "menu" && (
        <CoverMenu anchor={open.anchor} isImage={isImage} onOpen={setOpen} onReposition={reposition.start} onRemove={() => onChange(null)} />
      )}
      {open?.kind === "picker" && <CoverPicker pageId={pageId} anchor={open.anchor} cover={cover} onSelect={onChange} onClose={() => setOpen(null)} />}
    </>
  );
}

/** The cover above a page's title, with Change cover and Reposition (on hover; a tap menu on phones). */
export function PageCover({ pageId, cover, canEdit, onChange }: PageCoverProps): ReactElement {
  const reposition = useCoverReposition(cover.kind === "gallery" ? 50 : (cover.positionY ?? 50), (positionY) => {
    if (cover.kind !== "gallery") onChange({ ...cover, positionY });
  });
  const moving = canEdit && cover.kind !== "gallery" && reposition.draft !== null;

  return (
    <div className={`page-cover${moving ? " page-cover--moving" : ""}`} onKeyDown={moving ? reposition.onKeyDown : undefined}>
      <CoverSurface cover={cover} reposition={reposition} moving={moving} />
      {moving && <RepositionBar reposition={reposition} />}
      {canEdit && !moving && <CoverIdle pageId={pageId} cover={cover} onChange={onChange} reposition={reposition} />}
    </div>
  );
}

/** Keys work as soon as repositioning starts. A stable callback ref, so it runs once. */
function focusOnce(node: HTMLElement | null): void {
  node?.focus({ preventScroll: true });
}
