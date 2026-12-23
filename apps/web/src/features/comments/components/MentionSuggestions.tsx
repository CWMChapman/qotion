import type { MentionableUser } from "@tn/core/contracts";
import type { MentionTrigger } from "./composerText.ts";

/** The loaded list can be older than what is typed, so it is narrowed again here. */
export function matchingMentions(items: readonly MentionableUser[], trigger: MentionTrigger | null): readonly MentionableUser[] {
  if (trigger === null || trigger.query === "") return [];
  const needle = trigger.query.toLowerCase();
  return items.filter((user) => user.name.toLowerCase().includes(needle));
}

export function MentionSuggestions(props: {
  items: readonly MentionableUser[];
  active: number;
  onPick: (user: MentionableUser) => void;
}) {
  return (
    <ul role="listbox" aria-label="Mention suggestions" className="comments-composer__mentions">
      {props.items.map((user, index) => (
        <li
          key={user.id}
          role="option"
          aria-selected={index === props.active}
          className="comments-composer__option"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => props.onPick(user)}
        >
          {user.name}
        </li>
      ))}
    </ul>
  );
}
