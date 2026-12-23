import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { IconChevronLeft, IconClose } from "./Icons.tsx";
import { PushedPanel, SheetStackContext, useSheetMode, useSheetStack, type SheetPanel, type SheetStack } from "./SheetStack.tsx";
import { leaveGhost, lockScroll } from "./sheetDom.ts";
import { useBackToClose } from "./useBackToClose.ts";
import "./Sheet.css";

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  variant: "bottom" | "full";
  title?: string;
  /** Left header slot; a close button by default. */
  start?: ReactNode;
  /** Right header slot, such as Done. */
  end?: ReactNode;
  children: ReactNode;
}

/**
 * The one sheet of the app: scrim, grabber, optional header and a scrolling body. A sheet (or Popover) rendered
 * inside an open sheet pushes a panel into it instead of opening a second one.
 */
export function Sheet(props: SheetProps): ReactElement | null {
  const stack = useSheetStack();
  if (!props.open) return null;
  if (stack !== null) {
    return (
      <PushedPanel stack={stack} onClose={props.onClose} title={props.title} end={props.end}>
        {props.children}
      </PushedPanel>
    );
  }
  return createPortal(<RootSheet {...props} />, document.body);
}

function usePanels() {
  const [panels, setPanels] = useState<SheetPanel[]>([]);
  const [pushed, setPushed] = useState(false);
  const stack = useMemo<SheetStack>(
    () => ({
      push: (panel) => {
        setPushed(true);
        setPanels((all) => [...all, panel]);
        return () => setPanels((all) => all.filter((p) => p.id !== panel.id));
      },
      update: (id, header) => {
        setPanels((all) =>
          all.some((p) => p.id === id && (p.title !== header.title || p.end !== header.end))
            ? all.map((p) => (p.id === id ? { ...p, ...header } : p))
            : all,
        );
      },
    }),
    [],
  );
  return { panels, pushed, stack };
}

/** Root-sheet behaviour: Escape and Back, body scroll lock, and the exit animation. */
function useSheetBehaviour(panels: readonly SheetPanel[], onClose: () => void) {
  const root = useRef<HTMLDivElement>(null);
  const mobile = useSheetMode();
  const closeAll = (): void => {
    for (const panel of [...panels].reverse()) panel.close();
    onClose();
  };
  const latest = useRef(closeAll);
  useLayoutEffect(() => {
    latest.current = closeAll;
  });
  useBackToClose(mobile, () => {
    const top = panels.at(-1);
    if (top === undefined) return onClose();
    top.close();
    return true;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      latest.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  useLayoutEffect(() => {
    const node = root.current;
    if (node === null) return;
    const unlock = lockScroll();
    return () => {
      unlock();
      leaveGhost(node);
    };
  }, []);
  return { root, closeAll };
}

function RootSheet({ onClose, variant, title, start, end, children }: SheetProps): ReactElement {
  const { panels, pushed, stack } = usePanels();
  const { root, closeAll } = useSheetBehaviour(panels, onClose);
  const top = panels.at(-1);
  return (
    <div
      ref={root}
      className={`sheet-root sheet-root--${variant}`}
      role="dialog"
      aria-modal="true"
      aria-label={title ?? "Menu"}
      // Portals bubble through the React tree; keep the sheet's events from whatever opened it.
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="sheet-scrim" onClick={closeAll} />
      <div className={`sheet sheet--${variant}`}>
        <div className="sheet__grabber" aria-hidden="true" />
        {(top ?? title ?? start ?? end) !== undefined && (
          <SheetHeader top={top} onClose={onClose} title={title} start={start} end={end} />
        )}
        <div className="sheet__body">
          <SheetStackContext.Provider value={stack}>
            <div className={pushed ? "sheet__panel sheet__panel--returning" : "sheet__panel"} hidden={top !== undefined}>
              {children}
            </div>
          </SheetStackContext.Provider>
          {panels.map((panel) => (
            <div key={panel.id} ref={panel.setHost} className="sheet__panel sheet__panel--pushed" hidden={panel !== top} />
          ))}
        </div>
      </div>
    </div>
  );
}

type HeaderProps = Pick<SheetProps, "onClose" | "title" | "start" | "end"> & { top: SheetPanel | undefined };

function SheetHeader({ top, onClose, title, start, end }: HeaderProps): ReactElement {
  // A control that closes itself on `mousedown` may pop the panel before this click arrives: pop only once.
  const pressed = useRef<string | undefined>(undefined);
  return (
    <div className="sheet__header">
      <div className="sheet__start">
        {top !== undefined ? (
          <button
            type="button"
            className="sheet__button"
            aria-label="Back"
            onPointerDown={() => {
              pressed.current = top.id;
            }}
            onClick={() => {
              if (pressed.current === undefined || pressed.current === top.id) top.close();
              pressed.current = undefined;
            }}
          >
            <IconChevronLeft size={20} />
          </button>
        ) : (
          (start ?? (
            <button type="button" className="sheet__button" aria-label="Close" onClick={onClose}>
              <IconClose />
            </button>
          ))
        )}
      </div>
      <div className="sheet__title">{top === undefined ? title : top.title}</div>
      <div className="sheet__end">{top === undefined ? end : top.end}</div>
    </div>
  );
}
