import type { ReactElement } from "react";
import type { PeekMode } from "../../../common/routing/index.ts";
import { CheckMark, IconCenterPeek, IconFullPage, IconNewTab, IconSidePeek, Menu, MenuItem, Popover, useAnchor } from "../../../common/ui/index.ts";

export type PeekModeChoice = PeekMode | "tab";

const MENU_WIDTH = 220;

const CHOICES: ReadonlyArray<{ id: PeekModeChoice; text: string; Icon: (props: { size?: number }) => ReactElement }> = [
  { id: "side", text: "Side peek", Icon: IconSidePeek },
  { id: "center", text: "Center peek", Icon: IconCenterPeek },
  { id: "full", text: "Full page", Icon: IconFullPage },
  { id: "tab", text: "New tab", Icon: IconNewTab },
];

interface PeekModeMenuProps {
  /** The form the peek has now. */
  shown: "side" | "center";
  /** How this view is set to open rows; "full" while a returned-to row shows as a side peek. */
  mode: PeekMode;
  disabled: boolean;
  onChoose: (choice: PeekModeChoice) => void;
}

/** Notion's peek-mode switcher: how this view opens its rows. "New tab" opens this row once. */
export function PeekModeMenu({ shown, mode, disabled, onChoose }: PeekModeMenuProps): ReactElement {
  const menu = useAnchor();
  // Notion hangs this menu centred under the switcher, so it does not cover the row's title.
  const box = menu.anchor?.getBoundingClientRect();
  const point = box === undefined ? null : { x: box.left + box.width / 2 - MENU_WIDTH / 2, y: box.top, height: box.height };
  const Current = shown === "center" ? IconCenterPeek : IconSidePeek;
  return (
    <>
      <button
        type="button"
        className="icon-btn peek-tip"
        aria-label="Switch peek mode"
        aria-haspopup="menu"
        data-tip={menu.isOpen ? undefined : "Switch peek mode"}
        disabled={disabled}
        onClick={menu.toggle}
      >
        <Current size={18} />
      </button>
      {menu.isOpen && (
        <Popover anchor={menu.anchor} point={point} width={MENU_WIDTH} onClose={menu.close}>
          <Menu className="peek-mode-menu">
            {CHOICES.map(({ id, text, Icon }) => (
              <MenuItem
                key={id}
                checked={id === "tab" ? undefined : id === mode}
                onSelect={() => {
                  menu.close();
                  onChoose(id);
                }}
              >
                <Icon size={18} />
                {text}
                {id === mode && (
                  <span className="menu-check">
                    <CheckMark size={14} />
                  </span>
                )}
              </MenuItem>
            ))}
          </Menu>
        </Popover>
      )}
    </>
  );
}
