import { useCallback, useState, type MouseEvent, type ReactElement } from "react";
import { useIsMobile } from "../../../common/layout/useIsMobile.ts";
import { Menu, MenuSeparator, Popover, useAnchor } from "../../../common/ui/index.ts";
import { useOfflineStore } from "../../offline/index.ts";
import { MenuGlyph } from "./MenuGlyph.tsx";
import { MenuSwitchItem } from "./MenuSwitchItem.tsx";

interface AppearanceSubmenuProps {
  fullWidth?: boolean;
  smallText?: boolean;
  onToggleFullWidth?: () => void;
  onToggleSmallText?: () => void;
  /** Trashed or read-only. */
  locked: boolean;
}

const WIDTH = 245;

/**
 * Notion's "Appearance" flyout: Small text and Full width. Phones have no entry (the page still renders what was
 * set elsewhere).
 */
export function AppearanceSubmenu({ fullWidth = false, smallText = false, onToggleFullWidth, onToggleSmallText, locked }: AppearanceSubmenuProps): ReactElement | null {
  const menu = useAnchor();
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);
  const mobile = useIsMobile();
  // These writes are not queued for later.
  const offline = useOfflineStore((state) => !state.online || !state.reachable);
  const focusFirst = useCallback((node: HTMLDivElement | null) => {
    node?.querySelector<HTMLElement>("[role='switch']:not(:disabled)")?.focus({ preventScroll: true });
  }, []);
  if (mobile || (onToggleSmallText ?? onToggleFullWidth) === undefined) return null;
  const hint = offline ? "Needs a connection" : undefined;
  const disabled = locked || offline;
  const toggleOpen = (event: MouseEvent<HTMLElement>): void => {
    // Beside the page menu, which sits against the right edge.
    const rect = event.currentTarget.getBoundingClientRect();
    setPoint({ x: rect.left - WIDTH - 8, y: rect.top });
    menu.toggle(event);
  };
  return (
    <>
      <MenuSeparator />
      <button type="button" role="menuitem" className="menu-item" aria-haspopup="menu" aria-expanded={menu.isOpen} onClick={toggleOpen}>
        <MenuGlyph name="smallText" /> <span>Appearance</span>
      </button>
      {menu.isOpen && (
        <Popover anchor={menu.anchor} point={point} onClose={menu.close} width={WIDTH}>
          <div ref={focusFirst}>
            <Menu>
              {onToggleSmallText !== undefined && (
                <MenuSwitchItem icon={<MenuGlyph name="smallText" />} label="Small text" checked={smallText} disabled={disabled} hint={hint} onToggle={onToggleSmallText} />
              )}
              {onToggleFullWidth !== undefined && (
                <MenuSwitchItem icon={<MenuGlyph name="fullWidth" />} label="Full width" checked={fullWidth} disabled={disabled} hint={hint} onToggle={onToggleFullWidth} />
              )}
            </Menu>
          </div>
        </Popover>
      )}
    </>
  );
}
