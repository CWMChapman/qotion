// The link field: type a URL, or search pages by title and link one. Shared by the toolbar, the bar and the sheet.
import { PageId } from "@tn/core/contracts";
import { useContext, useId, useState, useSyncExternalStore } from "react";
import type { KeyboardEvent, ReactElement, SyntheticEvent } from "react";
import { activeWorkspace, pagePath } from "../../common/routing/index.ts";
import { IconPage } from "../../common/ui/Icons.tsx";
import { sidebarStore } from "../sidebar/index.ts";
import { HostPageContext } from "./duplicateDatabases.ts";
import { linkTargets, typedHref } from "./linkTargets.ts";
import { recentPageIds } from "./mentions/api.ts";
import type { PageItem } from "./mentions/items.ts";
import "./LinkForm.css";

export interface LinkFormProps {
  initial: string;
  onSubmit: (url: string) => void;
}

/** The page's own address on this origin: a stored link must be http(s), and the editor opens these in place. */
function pageHref(pageId: string): string | null {
  const workspace = activeWorkspace();
  const id = PageId.safeParse(pageId);
  const page = id.success ? sidebarStore.getState().pages[id.data] : undefined;
  return workspace === null || page === undefined ? null : `${window.location.origin}${pagePath(workspace, page.id)}`;
}

export function LinkForm({ initial, onSubmit }: LinkFormProps): ReactElement {
  const [value, setValue] = useState(initial);
  const [chosen, setChosen] = useState<number | null>(null);
  const listId = useId();
  const currentPageId = useContext(HostPageContext);
  const pages = useSyncExternalStore(sidebarStore.subscribe, () => sidebarStore.getState().pages);
  const { items, preset } = linkTargets({ value, pages: Object.values(pages), recent: recentPageIds(), currentPageId });
  const active = Math.min(chosen ?? preset, items.length - 1);
  const pick = (item: PageItem | undefined): void => {
    const href = item === undefined ? typedHref(value) : pageHref(item.pageId);
    if (href !== null) onSubmit(href);
  };
  const submit = (event: SyntheticEvent): void => {
    event.preventDefault();
    pick(items[active]);
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") return submit(event);
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step === 0 || items.length === 0) return;
    event.preventDefault();
    setChosen(active < 0 && step < 0 ? items.length - 1 : (active + step + items.length) % items.length);
  };
  return (
    <form className="link-form" onSubmit={submit} noValidate>
      <div className="link-sheet__form">
        <input
          aria-label="Link URL"
          role="combobox"
          aria-expanded={items.length > 0}
          aria-controls={listId}
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          placeholder="Paste a link or search pages"
          enterKeyHint="done"
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          autoFocus
          value={value}
          onKeyDown={onKeyDown}
          onChange={(event) => {
            setValue(event.target.value);
            setChosen(null);
          }}
        />
        <button type="submit" className="link-sheet__done">
          Done
        </button>
      </div>
      <ul id={listId} className="link-form__pages" role="listbox" aria-label="Pages to link">
        {items.map((item, index) => (
          <li key={item.key} id={`${listId}-${index}`} role="option" aria-selected={index === active}>
            <button type="button" className="link-form__page" onMouseDown={(event) => event.preventDefault()} onClick={() => pick(item)}>
              <span className="link-form__icon" aria-hidden="true">
                {item.icon ?? <IconPage size={16} />}
              </span>
              <span className="link-form__title">{item.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </form>
  );
}
