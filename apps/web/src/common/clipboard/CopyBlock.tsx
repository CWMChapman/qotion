import { useId, useState } from "react";
import type { ReactElement } from "react";
import { copyText } from "./copyText.ts";
import "./CopyBlock.css";

interface CopyBlockProps {
  /** The exact text to copy. */
  text: string;
  /** Names the block for screen readers, e.g. "Command for Terminal". */
  label: string;
}

/** A read-only block of text to paste somewhere else, with a Copy button. */
export function CopyBlock({ text, label }: CopyBlockProps): ReactElement {
  // Remembers which text the result is for, so switching to other text (Mac → Windows) never shows a stale "Copied".
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);
  const copy = (): void => {
    void copyText(text).then((ok) => setResult({ text, ok }));
  };
  const ok = result?.text === text ? result.ok : null;
  const id = useId();
  return (
    <div className="copy-block">
      <pre id={id} className="copy-block__text" role="group" aria-label={label} tabIndex={0}>
        <code>{text}</code>
      </pre>
      <button type="button" className="copy-block__copy" aria-describedby={id} onClick={copy}>
        {ok === true ? "Copied" : "Copy"}
      </button>
      {/* Always mounted, so screen readers announce the message when it appears. */}
      <span role="status" className="copy-block__status">
        {ok === false && "Couldn't copy. Select the text and copy it yourself."}
      </span>
    </div>
  );
}
