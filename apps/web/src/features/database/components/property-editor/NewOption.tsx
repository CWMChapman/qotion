import { useState } from "react";
import "./PropertyEditor.css";

const NAME_MAX = 100;

export interface NewOptionProps {
  onAdd: (name: string) => void;
  onClose: () => void;
}

/** The name field of a new option: Enter adds and keeps going, Escape or blur adds what is typed and closes. */
export function NewOption({ onAdd, onClose }: NewOptionProps) {
  const [name, setName] = useState("");
  const done = () => {
    onAdd(name);
    onClose();
  };
  return (
    <input
      autoFocus
      className="prop-editor__new-option"
      aria-label="New option name"
      enterKeyHint="done"
      placeholder="Option name"
      maxLength={NAME_MAX}
      value={name}
      onChange={(e) => setName(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => {
        // Enter and Escape during IME composition belong to the input method.
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") {
          onAdd(name);
          setName("");
        }
        if (e.key === "Escape") {
          // Only the input closes, not the popover around it.
          e.stopPropagation();
          onClose();
        }
      }}
    />
  );
}
