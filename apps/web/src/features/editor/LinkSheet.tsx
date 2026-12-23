// Touch link actions: the sheet for a tapped link.
import { useState } from "react";
import type { ReactElement } from "react";
import { copyText } from "../../common/clipboard/copyText.ts";
import { navigate } from "../../common/routing/index.ts";
import { Popover } from "../../common/ui/Popover.tsx";
import { toastStore } from "../../common/ui/toast.ts";
import { LinkForm } from "./LinkForm.tsx";
import { appPath } from "./links.ts";

export interface LinkSheetProps {
  anchor: HTMLAnchorElement;
  /** False for a viewer, a trashed page or one still syncing: only Open and Copy are offered. */
  editable: boolean;
  /** Rewrites the link's URL, or removes the link with `null`. */
  onChange: (href: string | null) => void;
  onClose: () => void;
}

function openHref(href: string, absolute: string): void {
  const path = href.startsWith("/") ? href : appPath(absolute, window.location.origin);
  if (path === null) window.open(absolute, "_blank", "noopener,noreferrer");
  else navigate(path);
}

function copyLink(url: string): void {
  void copyText(url).then((copied) => {
    if (!copied) toastStore.show({ message: "Could not copy the link." });
  });
}

export function LinkSheet({ anchor, editable, onChange, onClose }: LinkSheetProps): ReactElement {
  const [editing, setEditing] = useState(false);
  const href = anchor.getAttribute("href") ?? "";
  const done = (action: () => void) => (): void => {
    action();
    onClose();
  };
  return (
    <Popover anchor={anchor} onClose={onClose} width={320} className="link-sheet">
      <div className="link-sheet__url">{href}</div>
      {editing && editable ? (
        <LinkForm initial={href} onSubmit={(url) => done(() => onChange(url))()} />
      ) : (
        <>
          <button type="button" className="link-sheet__row" onClick={done(() => openHref(href, anchor.href))}>
            Open link
          </button>
          <button type="button" className="link-sheet__row" onClick={done(() => copyLink(anchor.href))}>
            Copy link
          </button>
          {editable && (
            <>
              <button type="button" className="link-sheet__row" onClick={() => setEditing(true)}>
                Edit link
              </button>
              <button type="button" className="link-sheet__row link-sheet__row--danger" onClick={done(() => onChange(null))}>
                Remove link
              </button>
            </>
          )}
        </>
      )}
    </Popover>
  );
}
