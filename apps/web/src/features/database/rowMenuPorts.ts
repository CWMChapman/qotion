// What the row menu needs from features that themselves import this one (Favorites, comments, the icon
// picker): the app registers them, so there is no import cycle. Until then the menu leaves those items out.
import type { ReactElement } from "react";
import type { RowId } from "@tn/core/contracts";
import type { AnchorPoint } from "../../common/ui/index.ts";

export interface RowIconPickerProps {
  anchor: HTMLElement | null;
  point: AnchorPoint | null;
  currentIcon: string | null;
  onSelect: (icon: string | null) => void;
  onClose: () => void;
}

export interface RowMenuPorts {
  favorites: {
    subscribe: (listener: () => void) => () => void;
    has: (rowId: RowId) => boolean;
    toggle: (rowId: RowId) => void;
  };
  /** Ask the row's page to focus its comment box once it is open. */
  requestComment: (rowId: RowId) => void;
  IconPicker: (props: RowIconPickerProps) => ReactElement | null;
}

let ports: RowMenuPorts | null = null;

export function registerRowMenuPorts(next: RowMenuPorts): void {
  ports = next;
}

export const rowMenuPorts = (): RowMenuPorts | null => ports;
