import type { UserId } from "@tn/core/contracts";
import { PersonChip } from "./PersonChip.tsx";

/** A card keeps one line, so it draws at most this many of the people. */
const CARD_AVATARS = 3;

/**
 * The people of a person value. A card shows the first by name, the next ones as avatars only (hidden by
 * CSS, so `PersonChip` stays as it is), then how many follow the first.
 */
export function PersonList({ people, card }: { people: readonly UserId[]; card: boolean }) {
  if (people.length === 0) return null;
  const shown = card ? people.slice(0, CARD_AVATARS) : people;
  const more = card ? people.length - 1 : 0;
  return (
    <span className={`person-list${card ? " person-list--card" : ""}`}>
      {shown.map((id) => (
        <PersonChip key={id} userId={id} />
      ))}
      {more > 0 && <span className="person-list__more">+{more}</span>}
    </span>
  );
}
