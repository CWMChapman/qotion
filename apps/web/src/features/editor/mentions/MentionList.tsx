import type { SuggestionMenuProps } from "@blocknote/react";
import { Fragment, useEffect, useRef } from "react";
import type { ReactElement } from "react";
import { initialOf } from "../../../common/text/initial.ts";
import { IconPage } from "../../../common/ui/Icons.tsx";
import type { MentionItem } from "./items.ts";
import "./MentionMenu.css";

const SECTIONS: Record<MentionItem["kind"], string> = { person: "People", page: "Pages", date: "Date" };

/** The popover list for the @ menu. Keyboard selection is driven by BlockNote; this only renders. */
export function MentionList({ items, selectedIndex, onItemClick, loadingState }: SuggestionMenuProps<MentionItem>): ReactElement {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [selectedIndex]);
  if (items.length === 0) {
    const text = loadingState === "loaded" ? "No results" : "Searching…";
    return <div className="mention-menu__empty">{text}</div>;
  }
  return (
    <ul ref={list} className="mention-menu" role="listbox" aria-label="Mention a person, page or date">
      {items.map((item, index) => (
        <Fragment key={item.key}>
          {items[index - 1]?.kind !== item.kind && (
            <li className="mention-menu__heading" role="presentation">
              {SECTIONS[item.kind]}
            </li>
          )}
          <li role="option" aria-selected={index === selectedIndex}>
            <button
              type="button"
              className="mention-menu__item"
              // Keep the editor's selection while the row is clicked.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onItemClick?.(item)}
            >
              {item.kind === "person" && (
                // Drawn from the attribute (MentionMenu.css) so the row's text stays the name.
                <span className="mention-menu__avatar" data-initial={initialOf(item.title, "?")} aria-hidden="true" />
              )}
              {item.kind === "page" && (
                <span className="mention-menu__icon" aria-hidden="true">
                  {item.icon ?? <IconPage size={16} />}
                </span>
              )}
              {item.title}
              {item.kind === "date" && <span className="mention-menu__date" data-date={item.date} aria-hidden="true" />}
            </button>
          </li>
        </Fragment>
      ))}
    </ul>
  );
}
