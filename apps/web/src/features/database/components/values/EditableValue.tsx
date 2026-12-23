import { type OptionId, type PropertyDefParsed, type PropertyValue, type FileItem, isComputedPropertyType, parseDateValue } from "@tn/core/contracts";
import { formatValue, pickedOptions, relatedOf } from "@tn/core/domain";
import { useIsMobile } from "../../../../common/layout/useIsMobile.ts";
import { useAnchor } from "../../../../common/ui/index.ts";
import { Checkbox } from "./Checkbox.tsx";
import { automaticHint } from "./automatic.ts";
import { FilesEditor } from "./FilesEditor.tsx";
import { DatePicker } from "./DatePicker.tsx";
import { OptionMenu } from "./OptionMenu.tsx";
import { PersonEditor } from "./PersonEditor.tsx";
import { RelationEditor } from "./RelationEditor.tsx";
import { TextEditor } from "./TextEditor.tsx";
import { ValueView, type ValueVariant } from "./ValueView.tsx";
import "./EditableValue.css";
import "./ValuesMobile.css";

export interface EditableValueProps {
  def: PropertyDefParsed;
  value: unknown;
  zone: string;
  variant: ValueVariant;
  placeholder?: string;
  /** Tooltip of a computed value; omit for the type's own. */
  hint?: string | undefined;
  /** Called with the new stored value. The caller decides what to do with it (store, API, draft). */
  onChange: (next: PropertyValue) => void;
  /** Select/multi-select/status only: creates an option and resolves to its id. Omit to hide the "Create option" row. */
  onCreateOption?: (name: string) => Promise<OptionId>;
  /** Files only: stores a picked file. Omit where there is no row page to hold it. */
  onUpload?: (file: File) => Promise<FileItem>;
}

type Anchor = ReturnType<typeof useAnchor>;

/**
 * A property value that edits itself on click: popover menus for select/status/date, a floating
 * text editor for text/url/number, and a direct toggle for checkboxes. Computed and unknown
 * properties are read-only. Holds no store; the caller supplies the value and handles changes.
 */
export function EditableValue({ def, value, zone, variant, placeholder, hint, onChange, onCreateOption, onUpload }: EditableValueProps) {
  if (def.type === "unknown") {
    return (
      <div className={`editable v-${variant} type-unknown readonly`}>
        <span className="placeholder">Unsupported property</span>
      </div>
    );
  }
  if (def.type === "checkbox") {
    return <CheckboxValue def={def} value={value} variant={variant} onChange={onChange} />;
  }
  return <TextualValue def={def} value={value} zone={zone} variant={variant} placeholder={placeholder} hint={hint ?? automaticHint(def.type)} onChange={onChange} onCreateOption={onCreateOption} onUpload={onUpload} />;
}

/** On a phone the whole cell toggles the box; a board card keeps its taps for opening the row. */
function CheckboxValue({ def, value, variant, onChange }: Pick<EditableValueProps, "def" | "value" | "variant" | "onChange">) {
  const wholeCell = useIsMobile() && variant !== "card";
  return (
    <div
      className={`editable v-${variant} type-checkbox`}
      // The box stops its own clicks, so only taps beside it arrive here.
      onClick={
        wholeCell
          ? (e) => {
              e.stopPropagation();
              onChange(value !== true);
            }
          : undefined
      }
    >
      <Checkbox checked={value === true} onChange={(c) => onChange(c)} label={def.name} />
    </div>
  );
}

function TextualValue({ def, value, zone, variant, placeholder, hint, onChange, onCreateOption, onUpload }: EditableValueProps) {
  const a = useAnchor();
  const readOnly = isComputedPropertyType(def.type);
  const empty = def.type === "relation" ? relatedOf(value).length === 0 : formatValue(def, value, { zone }) === "";

  return (
    <>
      <div
        className={`editable v-${variant} type-${def.type}${readOnly ? " readonly" : ""}${a.isOpen ? " editing" : ""}`}
        {...(readOnly || variant === "card" ? {} : { role: "button", tabIndex: 0 })}
        title={hint}
        aria-label={empty && !placeholder && !readOnly ? `Edit ${def.name}` : undefined}
        onClick={(e) => {
          if (readOnly) return;
          e.stopPropagation();
          a.open(e);
        }}
        onKeyDown={(e) => {
          // Only keys on the value itself: not on a link inside it, nor from the editor's portal.
          if (readOnly || e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
          e.preventDefault();
          a.open(e);
        }}
      >
        {empty ? <span className="placeholder">{placeholder ?? ""}</span> : <ValueView def={def} value={value} zone={zone} variant={variant} />}
      </div>
      {a.isOpen && <Editor def={def} value={value} zone={zone} onChange={onChange} onCreateOption={onCreateOption} onUpload={onUpload} a={a} />}
    </>
  );
}

/** The types typed into the floating text editor. */
const TYPED: ReadonlySet<PropertyDefParsed["type"]> = new Set(["title", "text", "number", "url", "email", "phone"]);

function Editor({ def, value, zone, onChange, onCreateOption, onUpload, a }: Pick<EditableValueProps, "def" | "value" | "zone" | "onChange" | "onCreateOption" | "onUpload"> & { a: Anchor }) {
  if (def.type === "select" || def.type === "status") {
    return (
      <OptionMenu
        def={def}
        selected={typeof value === "string" ? value : null}
        onPick={onChange}
        onClose={a.close}
        anchor={a.anchor}
        onCreateOption={onCreateOption}
      />
    );
  }
  if (def.type === "multi_select") {
    const multi = { selected: pickedOptions(def, value).map((o) => o.id), onChange };
    return <OptionMenu def={def} multi={multi} selected={null} onPick={() => undefined} onClose={a.close} anchor={a.anchor} onCreateOption={onCreateOption} />;
  }
  if (def.type === "person") {
    return <PersonEditor value={value} anchor={a.anchor} onChange={onChange} onClose={a.close} />;
  }
  if (def.type === "relation") {
    return <RelationEditor def={def} value={value} anchor={a.anchor} onChange={onChange} onClose={a.close} />;
  }
  if (def.type === "files") {
    return <FilesEditor value={value} anchor={a.anchor} onChange={onChange} onClose={a.close} onUpload={onUpload} />;
  }
  if (def.type === "date") {
    return <DatePicker value={parseDateValue(value)} zone={zone} onPick={onChange} onClose={a.close} anchor={a.anchor} />;
  }
  if (TYPED.has(def.type)) {
    return <TextEditor def={def} value={value} onCommit={onChange} onClose={a.close} anchor={a.anchor} />;
  }
  return null;
}
