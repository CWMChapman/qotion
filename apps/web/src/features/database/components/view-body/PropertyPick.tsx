import type { PropertyDefParsed, PropertyId } from "@tn/core/contracts";
import { Menu, MenuItem, Popover, useAnchor } from "../../../../common/ui/index.ts";

export interface PropertyPickProps {
  label: string;
  options: PropertyDefParsed[];
  onPick: (id: PropertyId) => void;
}

/** A button that opens a menu of properties (the calendar's date property, the board's group property). */
export function PropertyPick({ label, options, onPick }: PropertyPickProps) {
  const menu = useAnchor();
  return (
    <>
      <button type="button" className="btn-ghost" aria-haspopup="menu" aria-expanded={menu.isOpen} onClick={menu.toggle}>
        {label} ▾
      </button>
      {menu.isOpen && (
        <Popover anchor={menu.anchor} onClose={menu.close} width={220}>
          <Menu>
            {options.map((p) => (
              <MenuItem
                key={p.id}
                onSelect={() => {
                  menu.close();
                  onPick(p.id);
                }}
              >
                {p.name}
              </MenuItem>
            ))}
          </Menu>
        </Popover>
      )}
    </>
  );
}
