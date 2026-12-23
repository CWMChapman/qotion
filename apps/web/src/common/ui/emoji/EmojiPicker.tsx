import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import { useIsMobile } from "../../layout/useIsMobile.ts";
import { Popover, type AnchorPoint } from "../Popover.tsx";
import { searchEmoji } from "./emojiData.ts";
import "./EmojiPicker.css";

const COLUMNS = 10;
const STEPS: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -COLUMNS,
  ArrowDown: COLUMNS,
};

export interface EmojiPickerProps {
  anchor: HTMLElement | null;
  /** Pointer position to open at, for a menu with no anchor element. */
  point?: AnchorPoint | null;
  currentIcon: string | null;
  onSelect: (icon: string | null) => void;
  /** An icon was picked or removed (not "Random", which keeps the picker open). */
  onPicked?: () => void;
  onClose: () => void;
  /** A named set shown above the rest while nothing is searched for. */
  featured?: { title: string; icons: readonly string[] } | undefined;
  /** The dialog's accessible name. */
  label: string;
}

/** Arrow keys walk the grid; from the search box ArrowDown enters it. */
function moveFocus(event: KeyboardEvent<HTMLDivElement>): void {
  const step = STEPS[event.key];
  if (step === undefined) return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(".emoji-picker__btn")];
  const index = buttons.findIndex((button) => button === event.target);
  const next = index === -1 ? (event.key === "ArrowDown" ? buttons[0] : undefined) : buttons[index + step];
  if (next === undefined) return;
  event.preventDefault();
  next.focus();
}

/** Searchable emoji picker popover (a sheet on phones) for setting, randomising or clearing an icon. */
export function EmojiPicker({ anchor, point = null, currentIcon, onSelect, onPicked, onClose, label, featured }: EmojiPickerProps): ReactElement {
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const results = searchEmoji(query);
  const mobile = useIsMobile();
  const top = query === "" ? featured : undefined;

  // On a phone the keyboard would cover the grid.
  useEffect(() => {
    if (!mobile) searchRef.current?.focus();
  }, [mobile]);

  const select = (icon: string | null): void => {
    onSelect(icon);
    onPicked?.();
    onClose();
  };
  const selectRandom = (): void => {
    const all = searchEmoji("");
    const others = all.filter((emoji) => emoji !== currentIcon);
    onSelect(others[Math.floor(Math.random() * others.length)] ?? null);
  };

  const cell = (emoji: string): ReactElement => (
    <button
      key={emoji}
      type="button"
      className={`emoji-picker__btn${currentIcon === emoji ? " emoji-picker__btn--active" : ""}`}
      aria-label={`Icon ${emoji}`}
      onClick={() => select(emoji)}
    >
      {emoji}
    </button>
  );

  return (
    <Popover anchor={anchor} point={point} onClose={onClose} width={356} align="start">
      <div className="emoji-picker" role="dialog" aria-label={label} onKeyDown={moveFocus}>
        <div className="emoji-picker__bar">
          <input
            ref={searchRef}
            className="emoji-picker__search"
            type="search"
            enterKeyHint="search"
            aria-label="Search emoji"
            placeholder="Filter…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              const first = results[0];
              if (event.key !== "Enter" || first === undefined || event.nativeEvent.isComposing) return;
              // Focus moves to the title; the same key must not type into it.
              event.preventDefault();
              select(first);
            }}
          />
          <button type="button" className="emoji-picker__action" onClick={selectRandom}>
            Random
          </button>
          {currentIcon !== null && (
            <button type="button" className="emoji-picker__action" onClick={() => select(null)}>
              Remove
            </button>
          )}
        </div>
        <div className="emoji-picker__grid">
          {top !== undefined && <div className="emoji-picker__heading">{top.title}</div>}
          {top?.icons.map(cell)}
          {top !== undefined && <div className="emoji-picker__heading">Emoji</div>}
          {results.filter((emoji) => top?.icons.includes(emoji) !== true).map(cell)}
        </div>
        {results.length === 0 && <div className="emoji-picker__empty">No results</div>}
      </div>
    </Popover>
  );
}
