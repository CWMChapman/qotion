import type { ReactElement } from "react";
import type { ReadOnlyReason, WriteState } from "../collab/writeState.ts";
import "./CollabChrome.css";

const MESSAGES: Record<ReadOnlyReason, string> = {
  "editor-outdated": "Your editor is out of date, so this page is read-only. Reload to keep editing.",
  trashed: "",
  permission: "You can view this page but not edit it.",
  "too-large": "This page is too large to edit here, so it is read-only.",
};

export interface ReadOnlyBannerProps {
  state: WriteState;
  onReload?: () => void;
}

export function ReadOnlyBanner({ state, onReload }: ReadOnlyBannerProps): ReactElement | null {
  // A trashed page has its own banner (with Restore), so a second notice would only repeat it.
  if (state.writable || state.reason === "trashed") return null;
  const reload = onReload ?? ((): void => globalThis.location.reload());
  return (
    <div className="read-only-banner" role="status">
      <span>{MESSAGES[state.reason]}</span>
      {state.reason === "editor-outdated" && (
        <button type="button" className="read-only-banner-reload" onClick={reload}>
          Reload
        </button>
      )}
    </div>
  );
}
