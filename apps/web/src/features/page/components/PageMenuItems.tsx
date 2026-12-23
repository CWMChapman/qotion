import type { ReactElement, ReactNode } from "react";
import { MenuItem } from "../../../common/ui/index.ts";

interface ActionItemProps {
  icon: ReactNode;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

export function ActionItem({ icon, label, shortcut, disabled, danger, onSelect }: ActionItemProps): ReactElement {
  return (
    <MenuItem disabled={disabled} danger={danger} onSelect={onSelect}>
      {icon} <span>{label}</span>
      {shortcut !== undefined && (
        <kbd className="page-menu__shortcut" aria-hidden="true">
          {shortcut}
        </kbd>
      )}
    </MenuItem>
  );
}
