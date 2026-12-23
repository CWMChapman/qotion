// The editable title above an inline or linked database. Enter saves and moves into the rows, leaving the field saves,
// Escape reverts.
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { PageId } from "@tn/core/contracts";
import type { CollectionId } from "@tn/core/contracts";
import { databaseActions, databaseSelectors, databaseStore } from "../../../database/index.ts";
import { sidebarActions } from "../../../sidebar/index.ts";

export interface DatabaseTitleProps {
  collectionId: CollectionId;
  title: string;
  editable: boolean;
}

/** The first row's title cell of the table under this title; with no rows yet, its "New page" button. */
function firstRowTarget(input: HTMLElement): HTMLElement | null {
  const block = input.closest(".database-view-block");
  const cell = block?.querySelector<HTMLElement>(".t-row.t-body .t-title");
  if (cell) return cell.querySelector<HTMLElement>(".editable[tabindex]") ?? cell;
  return block?.querySelector<HTMLElement>(".t-new") ?? null;
}

/** A database's title is its page's title. The sidebar rename reports its own errors, so read back to learn the outcome. */
async function rename(collectionId: CollectionId, title: string): Promise<void> {
  await sidebarActions.rename(PageId.parse(collectionId), title);
  await databaseActions.loadCollection(collectionId);
  const saved = databaseSelectors.bundle(databaseStore.getState(), collectionId)?.collection.title;
  if (saved !== title) throw new Error("rename was not saved");
}

export function DatabaseTitle({ collectionId, title, editable }: DatabaseTitleProps): ReactElement {
  const [draft, setDraft] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const reverted = useRef(false);
  const latest = useRef(0);

  const commit = (): void => {
    const next = draft?.trim();
    if (reverted.current || next === undefined || next === title) {
      reverted.current = false;
      setDraft(null);
      return;
    }
    setFailed(false);
    // The draft stays on screen until the saved title has been loaded back, unless the user has typed on since.
    const sent = draft;
    const attempt = ++latest.current;
    const release = (): void => setDraft((current) => (current === sent ? null : current));
    rename(collectionId, next).then(release, () => {
      release();
      // A newer rename supersedes this one's outcome.
      if (attempt === latest.current) setFailed(true);
    });
  };

  return (
    <h2 className="database-view-title">
      <input
        aria-label="Database title"
        placeholder="Untitled"
        value={draft ?? title}
        readOnly={!editable}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          // Enter that confirms an IME composition belongs to the input method.
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Escape") reverted.current = true;
          const next = e.key === "Enter" ? firstRowTarget(e.currentTarget) : null;
          // Without this the same Enter would press the "New page" button it lands on.
          if (e.key === "Enter") e.preventDefault();
          // Moving focus blurs the title, which saves it.
          if (next) next.focus();
          else if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
      />
      {failed && <span role="alert">Could not rename</span>}
    </h2>
  );
}
