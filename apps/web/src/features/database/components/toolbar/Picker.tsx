import { Fragment, type ReactNode, useEffect } from "react";
import { CheckMark, IconChevronDown, Menu, MenuItem, Popover, useAnchor } from "../../../../common/ui/index.ts";
import "./Picker.css";

export interface PickerOption {
  value: string;
  label: string;
  /** How the choice is drawn (property icon, option pill); the label when omitted. */
  node?: ReactNode;
  /** Heading the choice sits under; a run of equal ones gets it once. */
  group?: string;
}

export interface PickerProps {
  /** Accessible name of the trigger. */
  label: string;
  value: string;
  options: readonly PickerOption[];
  onPick: (value: string) => void;
}

/** A styled stand-in for a native select: a button that opens a menu of choices. */
export function Picker({ label, value, options, onPick }: PickerProps) {
  const menu = useAnchor();
  const { anchor, close } = menu;
  const current = options.find((o) => o.value === value);
  useEffect(() => {
    if (anchor === null) return;
    // The popover around a picker stops mousedown from reaching Popover's own outside check, so listen in capture.
    const onDown = (e: MouseEvent) => {
      if (!(e.target instanceof Element)) return;
      if (e.target.closest(".picker-menu") === null && !anchor.contains(e.target)) close();
    };
    document.addEventListener("mousedown", onDown, true);
    return () => document.removeEventListener("mousedown", onDown, true);
  }, [anchor, close]);
  return (
    <>
      <button type="button" className="picker" aria-label={label} aria-haspopup="menu" aria-expanded={menu.isOpen} onClick={menu.toggle}>
        <span className="picker-value">{current === undefined ? <span className="muted">Select…</span> : (current.node ?? current.label)}</span>
        <IconChevronDown size={10} />
      </button>
      {menu.isOpen && (
        <Popover anchor={anchor} onClose={close} width={220}>
          <Menu className="picker-menu menu-scroll">
            {options.map((o, i) => (
              <Fragment key={o.value}>
                {o.group !== undefined && o.group !== options[i - 1]?.group && <div className="menu-heading">{o.group}</div>}
                <MenuItem
                  active={o.value === value}
                  onSelect={() => {
                    close();
                    onPick(o.value);
                  }}
                >
                  {o.node ?? o.label}
                  {o.value === value && (
                    <span className="menu-check">
                      <CheckMark size={12} />
                    </span>
                  )}
                </MenuItem>
              </Fragment>
            ))}
          </Menu>
        </Popover>
      )}
    </>
  );
}
