import type { ReactElement, ReactNode } from "react";

interface MenuSwitchItemProps {
  icon: ReactNode;
  label: string;
  checked: boolean;
  disabled?: boolean;
  /** Why it is disabled, shown on hover. */
  hint?: string;
  onToggle: () => void;
}

export function MenuSwitchItem({ icon, label, checked, disabled, hint, onToggle }: MenuSwitchItemProps): ReactElement {
  return (
    <button type="button" role="switch" aria-checked={checked} className="menu-item" disabled={disabled} title={hint} onClick={onToggle}>
      {icon} <span>{label}</span>
      <span className={`page-menu__switch${checked ? " page-menu__switch--on" : ""}`} aria-hidden="true" />
    </button>
  );
}
