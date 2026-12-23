import { useState } from "react";
import type { CommentBody, MentionableUser, UserId } from "@tn/core/contracts";
import {
  draftProblem,
  draftToBody,
  editText,
  emptyDraft,
  mergeDrafts,
  insertMention,
  openTrigger,
  type MentionTrigger,
} from "./composerText.ts";
import { clearDraft, restoreUnsent } from "./drafts.ts";
import { useAutoFocus, useAutoGrow, useCaret, useDraft, useTouchInput } from "./composerHooks.ts";
import { IconArrowUp } from "../../../common/ui/index.ts";
import { MentionSuggestions, matchingMentions } from "./MentionSuggestions.tsx";
import { type ComposerKeys, handleComposerKey } from "./composerKeys.ts";
import type { ComposerStart } from "./composerStart.ts";
import "./Composer.css";

export interface ComposerMentions {
  items: readonly MentionableUser[];
  onQuery(q: string): void;
}

export type { ComposerStart };

export interface ComposerProps {
  /** Used as the textarea's accessible name and placeholder. */
  placeholder: string;
  submitLabel: string;
  start?: ComposerStart;
  nameOf: (userId: UserId) => string;
  mentions: ComposerMentions;
  /** A promise that resolves `false` puts the text back in the box. */
  onSubmit: (body: CommentBody) => Promise<boolean> | void;
  onCancel?: () => void;
}

interface Popover {
  trigger: MentionTrigger;
  caret: number;
}

function composerClass({ compact, docked }: ComposerStart = {}, filled: boolean): string {
  return ["comments-composer", compact === true ? "comments-composer--compact" : "", docked === true ? "comments-composer--docked" : "", filled ? "comments-composer--filled" : ""]
    .filter(Boolean)
    .join(" ");
}

/** The send button shows once there is text; the docked composer keeps it, disabled until then. */
function submitFor(props: ComposerProps, { text, tooLong }: { text: string; tooLong: boolean }, run: () => void): Submit | undefined {
  const empty = text.trim() === "";
  const icon = props.start?.docked === true;
  return empty && !icon ? undefined : { label: props.submitLabel, disabled: empty || tooLong, icon, run };
}

function LimitNote({ counter, message }: ReturnType<typeof draftProblem>) {
  if (counter === null && message === null) return null;
  return (
    <div className="comments-composer__limit">
      {counter !== null ? <span>{counter}</span> : null}
      {message !== null ? <span role="alert">{message}</span> : null}
    </div>
  );
}

interface Submit {
  label: string;
  disabled: boolean;
  icon: boolean;
  run(): void;
}

function Actions({ onCancel, submit }: { onCancel?: () => void; submit?: Submit }) {
  if (onCancel === undefined && submit === undefined) return null;
  return (
    <div className="comments-composer__actions">
      {onCancel !== undefined ? (
        <button type="button" className="comments-composer__cancel" onClick={onCancel}>
          Cancel
        </button>
      ) : null}
      {submit !== undefined ? (
        <button type="button" className="comments-composer__submit" aria-label={submit.label} disabled={submit.disabled} onClick={submit.run}>
          {submit.icon ? <IconArrowUp /> : submit.label}
        </button>
      ) : null}
    </div>
  );
}

export function Composer(props: ComposerProps) {
  const [draft, setDraft] = useDraft(props.start, props.nameOf);
  const inputRef = useAutoFocus(props.start?.autoFocus === true);
  const { caret, setCaret, moveCaret, onSelect } = useCaret(inputRef, draft);
  const [dismissed, setDismissed] = useState(false);
  // Two boxes can share one draft (page discussion and panel): only the focused one lists mentions.
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  useAutoGrow(inputRef, draft.text);
  const enterIsNewline = useTouchInput();

  const trigger = dismissed || !focused ? null : openTrigger(draft, caret);
  const matches = matchingMentions(props.mentions.items, trigger);
  const popover: Popover | null = trigger === null || matches.length === 0 ? null : { trigger, caret };
  const selected = Math.min(active, Math.max(matches.length - 1, 0));

  function handleChange(value: string, valueCaret: number) {
    const { text, caret: nextCaret } = editText(draft, { text: value, caret: valueCaret });
    setDraft((current) => ({ ...current, text }));
    if (text === value) setCaret(nextCaret);
    else moveCaret(nextCaret);
    setDismissed(false);
    setActive(0);
    const next = openTrigger({ ...draft, text }, nextCaret);
    if (next !== null) props.mentions.onQuery(next.query);
  }

  function pick(user: MentionableUser) {
    if (popover === null) return;
    const result = insertMention(draft, { trigger: popover.trigger, caret: popover.caret, user: { userId: user.id, name: user.name } });
    setDraft(result.draft);
    moveCaret(result.caret);
    setActive(0);
  }

  function submit() {
    const body = draftToBody(draft);
    if (body === null) return;
    const result = props.onSubmit(body);
    setDraft(emptyDraft());
    setCaret(0);
    const draftKey = props.start?.draftKey;
    // The box is cleared at once; if the send fails the text comes back, here and in the stored draft.
    void result?.then((sent) => {
      if (sent) return;
      restoreUnsent(draftKey, draft);
      setDraft((typed) => mergeDrafts(draft, typed));
    });
  }

  function cancel() {
    if (props.start?.draftKey !== undefined) clearDraft(props.start.draftKey);
    props.onCancel?.();
  }

  const keys: ComposerKeys = {
    popover:
      popover === null
        ? null
        : {
            count: matches.length,
            move: (step) => setActive((selected + step + matches.length) % matches.length),
            pick: () => {
              const user = matches[selected];
              if (user !== undefined) pick(user);
            },
            dismiss: () => setDismissed(true),
          },
    editing: props.start?.spans !== undefined,
    hasText: draft.text !== "",
    enterIsNewline,
    submit,
    cancel,
    onCancel: props.onCancel,
  };

  const problem = draftProblem(draft);
  const compact = props.start?.compact === true;
  return (
    <div className={composerClass(props.start, draft.text !== "")}>
      <div className="comments-composer__field">
        <textarea
          ref={inputRef}
          className="comments-composer__input"
          aria-label={props.placeholder}
          placeholder={compact ? `${props.placeholder}…` : props.placeholder}
          rows={1}
          value={draft.text}
          onChange={(event) => handleChange(event.target.value, event.target.selectionStart)}
          onKeyDown={(event) => handleComposerKey(event, keys)}
          onSelect={onSelect}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        />
        {popover !== null ? <MentionSuggestions items={matches} active={selected} onPick={pick} /> : null}
      </div>
      <LimitNote {...problem} />
      <Actions
        onCancel={props.onCancel === undefined ? undefined : cancel}
        submit={submitFor(props, { text: draft.text, tooLong: problem.message !== null }, submit)}
      />
    </div>
  );
}
