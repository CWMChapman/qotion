import { useEffect, useRef, useState } from "react";
import { OptionColor, type PropertyDef, type SelectOption, StatusGroupId } from "@tn/core/contracts";
import { optionsOf } from "@tn/core/domain";
import { IconArrowDown, IconArrowUp, IconMore, IconTrash, Menu, MenuItem, MenuSeparator, Popover, useAnchor } from "../../../../common/ui/index.ts";
import { useIsMobile } from "../../../../common/layout/useIsMobile.ts";
import { type OptionsDef, editOption, moveOption, moveToGroup } from "./edits.ts";
import "./PropertyEditor.css";
import "../values/OptionMenu.css";

const GROUP_LABELS: Record<StatusGroupId, string> = { to_do: "To-do", in_progress: "In progress", complete: "Complete" };
const NAME_MAX = 100;
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export interface OptionActionsProps {
  def: OptionsDef;
  option: SelectOption;
  /** Receives the whole next config; the parent writes it. */
  onSave: (config: PropertyDef["config"]) => void;
  /** The phone property editor: Move up and Move down rows replace the drag handle, and the keyboard stays down. */
  reorder?: boolean;
}

/** The config without one option; a status also drops it from its group. */
function withoutOption(def: OptionsDef, id: string): PropertyDef["config"] {
  const options = def.config.options.filter((o) => o.id !== id);
  if (def.type !== "status") return { options };
  return { options, groups: def.config.groups.map((g) => ({ ...g, optionIds: g.optionIds.filter((x) => x !== id) })) };
}

/** The "..." button of one option row and the submenu it opens: rename, colour, status group and delete. */
export function OptionActions({ def, option, onSave, reorder = false }: OptionActionsProps) {
  const menu = useAnchor();
  const mobile = useIsMobile();
  return (
    <>
      <button type="button" className="option-more" aria-label="Option actions" aria-haspopup="menu" aria-expanded={menu.isOpen} onClick={menu.toggle}>
        <IconMore size={mobile ? 20 : 14} />
      </button>
      {menu.isOpen && <OptionSubmenu def={def} option={option} onSave={onSave} reorder={reorder} anchor={menu.anchor} onClose={menu.close} />}
    </>
  );
}

type SubmenuProps = OptionActionsProps & { anchor: HTMLElement | null; onClose: () => void };

function OptionSubmenu({ def, option, onSave, reorder, anchor, onClose }: SubmenuProps) {
  const mobile = useIsMobile();
  const [name, setName] = useState(option.name);
  const options = optionsOf(def);
  const at = options.findIndex((o) => o.id === option.id);
  const save = (config: PropertyDef["config"] | null) => config !== null && onSave(config);
  const commit = () => {
    const next = name.trim();
    if (next === "" || next === option.name) return;
    if (options.some((o) => o.id !== option.id && o.name.toLowerCase() === next.toLowerCase())) return setName(option.name);
    save(editOption(def, option.id, { name: next }));
  };
  const close = () => {
    commit();
    onClose();
  };
  const latestClose = useRef(close);
  useEffect(() => {
    latestClose.current = close;
  });
  useEffect(() => {
    // In the phone editor the sheet dismisses its own panels; closing on mousedown would eat the tap on its header.
    if (reorder) return;
    // A press in the surrounding popover does not reach Popover's outside check, so listen in capture.
    const onDown = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || anchor?.contains(e.target) === true) return;
      if (e.target.closest(".option-submenu") === null) latestClose.current();
    };
    document.addEventListener("mousedown", onDown, true);
    return () => document.removeEventListener("mousedown", onDown, true);
  }, [anchor, reorder]);
  const move = (by: -1 | 1) => () => {
    save(moveOption(def, option.id, by));
    onClose();
  };
  const group = def.type === "status" ? def.config.groups.find((g) => g.optionIds.includes(option.id))?.id : undefined;

  return (
    <Popover anchor={anchor} onClose={close} width={220} className="option-submenu">
      <div className="option-submenu__name">
        <input
          autoFocus={!reorder}
          enterKeyHint="done"
          aria-label="Option name"
          maxLength={NAME_MAX}
          value={name}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setName(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.stopPropagation();
            // Closing returns focus to the "..." button; without this the same Enter would click it open again.
            e.preventDefault();
            close();
          }}
        />
      </div>
      <Menu className="menu-scroll">
        {reorder && (
          <>
            <MenuItem disabled={at <= 0} onSelect={move(-1)}>
              <IconArrowUp /> Move up
            </MenuItem>
            <MenuItem disabled={at >= options.length - 1} onSelect={move(1)}>
              <IconArrowDown /> Move down
            </MenuItem>
          </>
        )}
        <MenuItem
          danger={reorder}
          onSelect={() => {
            onClose();
            onSave(withoutOption(def, option.id));
          }}
        >
          <IconTrash size={mobile ? 20 : 16} /> Delete
        </MenuItem>
        {def.type === "status" && (
          <>
            <MenuSeparator />
            <div className="menu-heading">Group</div>
            {StatusGroupId.options.map((g) => (
              <MenuItem key={g} active={g === group} onSelect={() => save(moveToGroup(def, option.id, g))}>
                {GROUP_LABELS[g]}
                {g === group && <span className="menu-check">✓</span>}
              </MenuItem>
            ))}
          </>
        )}
        <MenuSeparator />
        <div className="menu-heading">Colors</div>
        {OptionColor.options.map((c) => (
          <MenuItem key={c} onSelect={() => save(editOption(def, option.id, { color: c }))}>
            <span className={`option-swatch pill--${c}`} /> {capital(c)}
            {c === option.color && <span className="menu-check">✓</span>}
          </MenuItem>
        ))}
      </Menu>
    </Popover>
  );
}
