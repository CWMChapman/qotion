// Unsent comment text, per composer. Memory first; sessionStorage keeps it across a reload of the tab.
import { UserId } from "@tn/core/contracts";
import { z } from "zod";
import { type Draft, emptyDraft, mergeDrafts } from "./composerText.ts";

const PREFIX = "tn.comment-draft.";
const memory = new Map<string, Draft>();

// Storage may hold anything, including a shape an older build wrote.
const StoredDraft = z.object({
  text: z.string(),
  mentions: z.array(z.object({ userId: UserId, name: z.string() })),
});

export function loadDraft(key: string): Draft | null {
  const known = memory.get(key);
  if (known !== undefined) return known;
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(PREFIX + key) ?? "null");
    return StoredDraft.safeParse(parsed).data ?? null;
  } catch {
    return null;
  }
}

export function clearDraft(key: string): void {
  memory.delete(key);
  try {
    window.sessionStorage.removeItem(PREFIX + key);
  } catch {
    // Storage can be blocked; the memory copy is gone either way.
  }
}

export function saveDraft(key: string, draft: Draft): void {
  if (draft.text === "") {
    clearDraft(key);
    return;
  }
  memory.set(key, draft);
  try {
    window.sessionStorage.setItem(PREFIX + key, JSON.stringify(draft));
  } catch {
    // Storage can be blocked or full; the memory copy still serves this session.
  }
}

/** Stores a draft that failed to send, ahead of any newer text: its composer may have been closed meanwhile. */
export function restoreUnsent(key: string | undefined, unsent: Draft): void {
  if (key !== undefined) saveDraft(key, mergeDrafts(unsent, loadDraft(key) ?? emptyDraft()));
}
