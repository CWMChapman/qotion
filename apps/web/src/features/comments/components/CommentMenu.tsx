import type { KeyboardEvent, ReactElement, RefObject } from "react";
import { flushSync } from "react-dom";
import { CheckMark, IconCompose, IconCopy, IconMore, IconReset, IconTrash, Menu, MenuItem, Popover, useAnchor } from "../../../common/ui/index.ts";
import { useOfflineStore } from "../../offline/index.ts";

export interface CommentMenuContext {
  own: boolean;
  /** A workspace admin or owner. */
  canModerate: boolean;
  /** The page is in Trash. */
  readOnly: boolean;
  resolved: boolean;
}

export type CommentMenuId = "edit" | "delete" | "copy" | "resolve";

export interface CommentMenuEntry {
  id: CommentMenuId;
  label: string;
  disabled: boolean;
}

/** Who sees what. The server enforces the same rules. */
export function commentMenuItems({ own, canModerate, readOnly, resolved, online }: CommentMenuContext & { online: boolean }): CommentMenuEntry[] {
  const write = (shown: boolean, id: CommentMenuId, label: string): CommentMenuEntry[] =>
    shown && !readOnly ? [{ id, label, disabled: !online }] : [];
  return [
    ...write(own, "edit", "Edit"),
    { id: "copy", label: "Copy link", disabled: false },
    ...write(true, "resolve", resolved ? "Reopen thread" : "Resolve thread"),
    ...write(own || canModerate, "delete", "Delete"),
  ];
}

const ICONS: Record<CommentMenuId, ReactElement> = {
  edit: <IconCompose />,
  copy: <IconCopy />,
  resolve: <CheckMark />,
  delete: <IconTrash />,
};

export interface CommentMenuProps {
  buttonRef: RefObject<HTMLButtonElement | null>;
  context: CommentMenuContext;
  /** An entry without an action is not offered. */
  actions: Partial<Record<CommentMenuId, () => void>>;
}

/** The "…" of a comment: a popover, or a sheet on a phone. */
export function CommentMenu({ buttonRef, context, actions }: CommentMenuProps) {
  const menu = useAnchor();
  const online = useOfflineStore((s) => s.online);
  const entries = commentMenuItems({ ...context, online }).filter((entry) => actions[entry.id] !== undefined);
  if (entries.length === 0) return null;
  // The comments drawer closes on any Escape nothing has claimed.
  const claimEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    menu.close();
  };
  const pick = (id: CommentMenuId) => () => {
    // The menu's panel is gone before the action: the editor it opens must be visible to take focus.
    flushSync(menu.close);
    actions[id]?.();
  };
  return (
    <>
      <button type="button" ref={buttonRef} className="comments-item__menu" aria-label="Comment actions" onClick={menu.toggle}>
        <IconMore />
      </button>
      {menu.isOpen ? (
        <Popover anchor={menu.anchor} onClose={menu.close} align="end" width={200}>
          <div onKeyDown={claimEscape}>
            <Menu>
              {entries.map(({ id, label, disabled }) => (
                <MenuItem key={id} danger={id === "delete"} disabled={disabled} onSelect={pick(id)}>
                  {id === "resolve" && context.resolved ? <IconReset /> : ICONS[id]}
                  {label}
                </MenuItem>
              ))}
            </Menu>
          </div>
          {entries.some((entry) => entry.disabled) ? <p className="comments-item__hint">You're offline</p> : null}
        </Popover>
      ) : null}
    </>
  );
}
