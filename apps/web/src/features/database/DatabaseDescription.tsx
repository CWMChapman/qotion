import { useEffect, useRef } from "react";
import { COLLECTION_DESCRIPTION_MAX } from "@tn/core/contracts";

export interface DatabaseDescriptionProps {
  value: string;
  /** The value is not saved yet (a save is running or failed): leaving the field sends it again. */
  unsaved: boolean;
  autoFocus: boolean;
  onSave: (next: string) => void;
  onDone: () => void;
}

/** The editable line under a database title: saves on blur or Enter; Escape restores the saved text. */
export function DatabaseDescription({ value, unsaved, autoFocus, onSave, onDone }: DatabaseDescriptionProps) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (element !== null && element !== document.activeElement) element.value = value;
  }, [value]);

  return (
    <textarea
      ref={ref}
      className="db-desc db-desc-input"
      rows={1}
      defaultValue={value}
      autoFocus={autoFocus}
      maxLength={COLLECTION_DESCRIPTION_MAX}
      placeholder="Add a description"
      aria-label="Database description"
      onBlur={(event) => {
        const next = event.target.value.trim();
        if (next !== value || unsaved) onSave(next);
        onDone();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") event.currentTarget.value = value;
        if (event.key === "Escape" || (event.key === "Enter" && !event.shiftKey)) {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
    />
  );
}
