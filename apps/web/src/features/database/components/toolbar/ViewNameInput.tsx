import { useEffect, useRef, useState } from "react";
import type { View } from "@tn/core/contracts";
import { databaseActions } from "../../store.ts";

/** The view's editable name. Saved on Enter, on blur, and when the menu closes while it still has the focus. */
export function ViewNameInput({ view }: { view: View }) {
  const [draft, setDraft] = useState(view.config.name);
  const latest = useRef({ draft, name: view.config.name });
  useEffect(() => {
    latest.current = { draft, name: view.config.name };
  });
  const commit = useRef(() => {
    const name = latest.current.draft.trim();
    if (name === "" || name === latest.current.name) return;
    latest.current.name = name;
    databaseActions.updateView(view.config.id, (c) => ({ ...c, name }));
  });
  useEffect(() => commit.current, []);
  return (
    <input
      className="view-settings-name"
      aria-label="View name"
      maxLength={100}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => commit.current()}
      onKeyDown={(e) => {
        // The Enter that confirms an IME composition is not a rename.
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") commit.current();
      }}
    />
  );
}
