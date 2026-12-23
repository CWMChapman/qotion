import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useIsMobile } from "../layout/useIsMobile.ts";

export interface SheetPanel {
  id: string;
  title?: string;
  end?: ReactNode;
  close: () => void;
  /** Receives the element inside the sheet that the panel's content is rendered into. */
  setHost: (host: HTMLElement | null) => void;
}

export interface SheetStack {
  /** Adds a panel on top; returns its removal. */
  push: (panel: SheetPanel) => () => void;
  /** Replaces a panel's header content. */
  update: (id: string, header: Pick<SheetPanel, "title" | "end">) => void;
}

export const SheetStackContext = createContext<SheetStack | null>(null);

export const useSheetStack = (): SheetStack | null => useContext(SheetStackContext);

/** Whether menus and popovers render as sheets. */
export function useSheetMode(): boolean {
  return useIsMobile();
}

interface PushedPanelProps {
  stack: SheetStack;
  onClose: () => void;
  title?: string;
  end?: ReactNode;
  children: ReactNode;
}

/** A sheet opened from inside a sheet: its content becomes a panel of the one already open. */
export function PushedPanel({ stack, onClose, title, end, children }: PushedPanelProps): ReactElement | null {
  const id = useId();
  const [host, setHost] = useState<HTMLElement | null>(null);
  const latest = useRef({ onClose, title, end });
  useLayoutEffect(() => {
    latest.current = { onClose, title, end };
  });
  useLayoutEffect(
    () => stack.push({ id, title: latest.current.title, end: latest.current.end, close: () => latest.current.onClose(), setHost }),
    [stack, id],
  );
  useLayoutEffect(() => stack.update(id, { title, end }), [stack, id, title, end]);
  return host === null ? null : createPortal(children, host);
}
