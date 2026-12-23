import { useState } from "react";
import { IconChevronRight, IconCompose, IconCopy, IconMore, IconTrash, Menu, MenuItem, Popover, useAnchor } from "../../../../common/ui/index.ts";
import type { DefaultScope } from "../../templates.ts";

export interface TemplateRowMenuProps {
  /** The row it belongs to, for the button's name. */
  name: string;
  onSetDefault: (scope: DefaultScope) => void;
  /** Absent on the "Empty" row, which only takes a default. */
  template?: { onEdit: () => void; onDuplicate: () => void; onDelete: () => void };
}

/** The "•••" of one row in the New menu. */
export function TemplateRowMenu({ name, onSetDefault, template }: TemplateRowMenuProps) {
  const menu = useAnchor();
  const sub = useAnchor();
  const [host, setHost] = useState<HTMLElement | null>(null);
  const run = (action: () => void) => () => {
    sub.close();
    menu.close();
    action();
  };
  return (
    <>
      <button type="button" role="menuitem" className="tpl-row__more" aria-label={`Options for ${name}`} title={template === undefined ? "Options" : "Edit this template"} aria-haspopup="menu" aria-expanded={menu.isOpen} onClick={menu.toggle}>
        <IconMore size={16} />
      </button>
      {menu.isOpen && (
        <Popover anchor={menu.anchor} onClose={menu.close} width={200} align="end">
          <Menu>
            <span className="tpl-sub" ref={setHost}>
              <MenuItem onSelect={() => sub.openAt(host)}>
                Set as default <IconChevronRight size={14} />
              </MenuItem>
            </span>
            {template !== undefined && (
              <>
                <MenuItem onSelect={run(template.onEdit)}>
                  <IconCompose size={15} /> Edit
                </MenuItem>
                <MenuItem onSelect={run(template.onDuplicate)}>
                  <IconCopy size={15} /> Duplicate
                </MenuItem>
                <MenuItem danger onSelect={run(template.onDelete)}>
                  <IconTrash size={15} /> Delete
                </MenuItem>
              </>
            )}
          </Menu>
        </Popover>
      )}
      {menu.isOpen && sub.isOpen && (
        <Popover anchor={sub.anchor} onClose={sub.close} width={180} placement="side">
          <Menu>
            <MenuItem onSelect={run(() => onSetDefault("view"))}>For this view</MenuItem>
            <MenuItem onSelect={run(() => onSetDefault("all"))}>For all views</MenuItem>
          </Menu>
        </Popover>
      )}
    </>
  );
}
