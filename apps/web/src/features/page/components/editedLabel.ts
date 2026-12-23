import { relativeTime } from "../../../common/time/relativeTime.ts";

/** "Edited just now / 5m ago / 3h ago / 2d ago", then the date. */
export function editedLabel(updatedAt: string, now: number): string {
  return `Edited ${relativeTime(updatedAt, now)}`;
}
