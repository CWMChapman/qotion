import { type ChangeEvent, type FocusEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { PlainValue, type PropertyDefParsed, type PropertyValue, SafeUrl } from "@tn/core/contracts";
import { parseNumberInput, richTextFromPlain, textFromValue } from "@tn/core/domain";
import { useIsMobile } from "../../../../common/layout/useIsMobile.ts";
import { Popover, toastStore } from "../../../../common/ui/index.ts";
import { TextEditorSheet } from "./TextEditorSheet.tsx";
import "./TextEditor.css";

export interface TextEditorProps {
  def: PropertyDefParsed;
  value: unknown;
  onCommit: (v: PropertyValue) => void;
  onClose: () => void;
  anchor: HTMLElement | null;
}

function initialText(def: PropertyDefParsed, value: unknown): string {
  if (def.type === "number") return typeof value === "number" ? String(value) : "";
  if (def.type === "url" || def.type === "email" || def.type === "phone") return typeof value === "string" ? value : "";
  return textFromValue(value);
}

/**
 * Multi-line text / url / number editor that lies over the value, like Notion's cell editor.
 * Commits once: Enter, Escape, blur or an outside click; an unchanged text writes nothing. Input that cannot
 * be stored keeps the editor open on Enter, and is reverted with a message on the other ways out.
 */
export function TextEditor({ def, value, onCommit, onClose, anchor }: TextEditorProps) {
  const [initial] = useState(() => initialText(def, value));
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const mobile = useIsMobile();
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const done = useRef(false);
  const width = Math.max(anchor?.offsetWidth ?? 240, 180);

  const finish = (stay: boolean) => {
    if (done.current) return;
    const parsed: Parsed = text === initial ? {} : parseText(def, text);
    if (parsed.error !== undefined && stay) {
      setError(parsed.error);
      return;
    }
    done.current = true;
    if (parsed.error !== undefined) toastStore.show({ message: `${parsed.error}. Change not saved.` });
    if (parsed.value !== undefined) onCommit(parsed.value);
    onClose();
  };
  const dismiss = () => finish(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    moveCaretToEnd(el);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (el instanceof HTMLTextAreaElement) {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [text]);

  const fieldProps = {
    ref,
    value: text,
    "aria-label": def.name,
    "aria-invalid": error !== null,
    enterKeyHint: "done" as const,
    placeholder: def.type === "url" ? "Paste a link…" : "Empty",
    // A pushed panel mounts its field after the effects above have run.
    autoFocus: mobile,
    onFocus: mobile ? (e: FocusEvent<HTMLTextAreaElement | HTMLInputElement>) => moveCaretToEnd(e.currentTarget) : undefined,
    onChange: (e: ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) => {
      setText(e.target.value);
      setError(null);
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === "Enter" && (!e.shiftKey || def.type !== "text")) {
        e.preventDefault();
        finish(true);
      }
      if (e.key === "Escape") {
        e.preventDefault();
        dismiss();
      }
    },
    // A sheet is left through Done, the scrim or Back; its own rows must not close it by taking focus.
    onBlur: mobile ? undefined : dismiss,
  };
  const body = (
    <>
      {mobile && def.type === "url" ? <input {...fieldProps} type="url" inputMode="url" /> : <textarea {...fieldProps} rows={1} inputMode={def.type === "number" ? "decimal" : undefined} />}
      {error !== null && (
        <div className="text-editor-error" role="alert">
          {error}
        </div>
      )}
    </>
  );

  if (mobile) {
    return (
      <TextEditorSheet title={def.name} link={linkIn(def, text)} onDone={() => finish(true)} onClose={dismiss}>
        {body}
      </TextEditorSheet>
    );
  }
  return (
    <Popover anchor={anchor} onClose={dismiss} width={width} placement="over" className="text-editor">
      {body}
    </Popover>
  );
}

/** The openable link a URL field holds, or null. */
function linkIn(def: PropertyDefParsed, text: string): string | null {
  const parsed = def.type === "url" ? parseUrl(text.trim()).value : null;
  return typeof parsed === "string" ? parsed : null;
}

function moveCaretToEnd(el: HTMLTextAreaElement | HTMLInputElement): void {
  // A URL input has no selection API.
  if (el instanceof HTMLTextAreaElement) el.setSelectionRange(el.value.length, el.value.length);
}

/** The value to store, or why the text cannot be stored; neither for a type this editor does not write. */
interface Parsed {
  value?: PropertyValue;
  error?: string;
}

function parseText(def: PropertyDefParsed, text: string): Parsed {
  const trimmed = text.trim();
  switch (def.type) {
    case "number":
      return trimmed === "" ? { value: null } : parseNumberInput(trimmed, def.config.format);
    case "url":
      return parseUrl(trimmed);
    case "email":
    case "phone": {
      if (trimmed === "") return { value: null };
      const plain = PlainValue.safeParse(trimmed);
      return plain.success ? { value: plain.data } : { error: "Too long" };
    }
    case "title":
    case "text":
      return { value: richTextFromPlain(text) };
    default:
      return {};
  }
}

const EMAIL = /^[^\s@/:]+@[^\s@/]+\.[^\s@/]+$/;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
/** "localhost:3000" and "example.com:8080/x" are bare hosts with a port, not schemes. */
const HOST_PORT = /^(localhost|[a-z0-9-]+(\.[a-z0-9-]+)+):\d+([/?#]|$)/i;
const LINK_SCHEME = /^(https?|mailto):/i;

function parseUrl(trimmed: string): Parsed {
  if (trimmed === "") return { value: null };
  const invalid = { error: "Not a valid link" };
  let url = trimmed;
  if (EMAIL.test(trimmed)) url = `mailto:${trimmed}`;
  else if (/\s/.test(trimmed)) return invalid;
  // The stored contract needs a scheme; the value view hides "https://" again.
  else if (!SCHEME.test(trimmed) || HOST_PORT.test(trimmed)) url = `https://${trimmed}`;
  else if (!LINK_SCHEME.test(trimmed)) return invalid;
  const parsed = SafeUrl.safeParse(url);
  return parsed.success ? { value: parsed.data } : invalid;
}
