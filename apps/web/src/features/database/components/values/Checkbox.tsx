import { CheckMark } from "../../../../common/ui/index.ts";
import "./Checkbox.css";

export interface CheckboxProps {
  checked: boolean;
  /** Omit for a read-only box. */
  onChange?: (checked: boolean) => void;
  label?: string;
}

export function Checkbox({ checked, onChange, label }: CheckboxProps) {
  const toggle = () => onChange?.(!checked);
  return (
    <span
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      tabIndex={onChange ? 0 : -1}
      className={`checkbox${checked ? " checked" : ""}${onChange ? " interactive" : ""}`}
      onClick={(e) => {
        if (!onChange) return;
        e.stopPropagation();
        toggle();
      }}
      onKeyDown={(e) => {
        if (onChange && (e.key === " " || e.key === "Enter")) {
          e.preventDefault();
          toggle();
        }
      }}
    >
      {checked && <CheckMark size={12} />}
    </span>
  );
}
