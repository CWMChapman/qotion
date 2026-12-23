import type { ReactNode } from "react";
import { copyLinkWithToast } from "../../../../common/clipboard/copyText.ts";
import { IconArrowUpRight, IconCopy, Sheet } from "../../../../common/ui/index.ts";
import "./TextEditor.css";

interface TextEditorSheetProps {
  title: string;
  /** The link the field holds, when it holds one: offered to open and copy. */
  link: string | null;
  onDone: () => void;
  onClose: () => void;
  children: ReactNode;
}

/** The phone form of the text, URL and number editor: a bottom sheet with Done. */
export function TextEditorSheet({ title, link, onDone, onClose, children }: TextEditorSheetProps) {
  const done = (
    // Keeps the keyboard up when the value is rejected.
    <button type="button" className="text-editor-done" onMouseDown={(e) => e.preventDefault()} onClick={onDone}>
      Done
    </button>
  );
  return (
    <Sheet open variant="bottom" title={title} end={done} onClose={onClose}>
      <div className="popover popover--sheet text-editor" onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
        {children}
        {link !== null && <LinkRows link={link} />}
      </div>
    </Sheet>
  );
}

function LinkRows({ link }: { link: string }) {
  return (
    <>
      <a className="text-editor-row" href={link} target="_blank" rel="noreferrer">
        <IconArrowUpRight /> Open link
      </a>
      <button type="button" className="text-editor-row" onClick={() => void copyLinkWithToast(link)}>
        <IconCopy /> Copy link
      </button>
    </>
  );
}
