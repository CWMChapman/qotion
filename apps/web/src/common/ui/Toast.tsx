import { useRef, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { IconClose } from "./Icons.tsx";
import { toastStore, type ToastAction, type ToastItem } from "./toast.ts";
import "./Toast.css";

function ToastRow({ item }: { item: ToastItem }): ReactElement {
  const handleAction = (action: ToastAction): void => {
    toastStore.dismiss(item.id);
    void action.onAction();
  };

  // The countdown stops while the pointer or the keyboard focus is on the toast.
  const held = useRef({ hover: false, focus: false });
  const hold = (key: "hover" | "focus", on: boolean): void => {
    held.current[key] = on;
    if (held.current.hover || held.current.focus) toastStore.pause(item.id);
    else toastStore.resume(item.id);
  };

  return (
    <div
      className="toast"
      role="status"
      aria-live="polite"
      onMouseEnter={() => hold("hover", true)}
      onMouseLeave={() => hold("hover", false)}
      onFocus={() => hold("focus", true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) hold("focus", false);
      }}
    >
      <span className="toast__message">{item.message}</span>
      {[item.action, item.secondary].map(
        (action) =>
          action !== undefined && (
            <button key={action.label} type="button" className="toast__action" onClick={() => handleAction(action)}>
              {action.label}
            </button>
          ),
      )}
      <button
        type="button"
        className="toast__close"
        aria-label="Dismiss notification"
        onClick={() => toastStore.dismiss(item.id)}
      >
        <IconClose size={12} />
      </button>
    </div>
  );
}

/** Renders active transient toast notifications (e.g. "Moved to Trash" with Undo). */
export function Toaster(): ReactElement | null {
  const items = useSyncExternalStore(toastStore.subscribe, toastStore.getState, toastStore.getState);
  if (items.length === 0) return null;
  return (
    <div className="toaster" aria-label="Notifications">
      {items.map((item) => (
        <ToastRow key={item.id} item={item} />
      ))}
    </div>
  );
}
