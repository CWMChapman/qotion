import { DOC_FRAGMENT } from "@tn/core/contracts";
import { useCallback, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import * as Y from "yjs";
import "./BlankSlot.css";

const SHELL: readonly string[] = ["blockGroup", "blockContainer", "paragraph"];

/** Nothing written yet: at most one paragraph, with no text and nothing else in it. */
export function isBlankDoc(doc: Y.Doc): boolean {
  let node: Y.XmlFragment = doc.getXmlFragment(DOC_FRAGMENT);
  while (node.length === 1) {
    const child: unknown = node.get(0);
    if (child instanceof Y.XmlText) return child.length === 0;
    if (!(child instanceof Y.XmlElement) || !SHELL.includes(child.nodeName)) return false;
    node = child;
  }
  return node.length === 0;
}

interface BlankSlotProps {
  doc: Y.Doc;
  editable: boolean;
  /** Whether the server's state is in `doc` now: an old local copy may be blank when the page no longer is. */
  isSynced: () => boolean;
  render: ((isBlank: () => boolean) => ReactNode) | undefined;
}

/** Shows `render` under the first line while the body is blank; it floats, so typing moves nothing. */
export function BlankSlot({ doc, editable, isSynced, render }: BlankSlotProps): ReactElement | null {
  const subscribe = useCallback(
    (onChange: () => void) => {
      doc.on("update", onChange);
      return () => doc.off("update", onChange);
    },
    [doc],
  );
  const isBlank = (): boolean => isSynced() && isBlankDoc(doc);
  const blank = useSyncExternalStore(subscribe, isBlank);
  if (!blank || !editable || render === undefined) return null;
  return <div className="editor-blank-slot">{render(isBlank)}</div>;
}
