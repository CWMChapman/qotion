import {
  type CommentBody,
  type CommentSpan,
  CommentBody as CommentBodySchema,
  COMMENT_LIMITS,
  type UserId,
} from "@tn/core/contracts";

// The composer edits plain text; each inserted mention remembers who it is. Spans are built on submit.

export interface MentionRecord {
  userId: UserId;
  name: string;
}

export interface Draft {
  text: string;
  mentions: readonly MentionRecord[];
}

export interface MentionTrigger {
  /** Index of the `@` that opens the popover. */
  start: number;
  query: string;
}

const TRIGGER = /(^|\s)@([^\s@]*)$/;

export function emptyDraft(): Draft {
  return { text: "", mentions: [] };
}

/** The `@query` word that ends at the caret, if the caret sits in one. */
export function mentionTrigger(text: string, caret: number): MentionTrigger | null {
  const before = text.slice(0, caret);
  const match = TRIGGER.exec(before);
  if (match === null) return null;
  const query = match[2] ?? "";
  return { start: before.length - query.length - 1, query };
}

export interface MentionInsert {
  trigger: MentionTrigger;
  /** Where the caret was when the popover was open; the `@query` ends there. */
  caret: number;
  user: MentionRecord;
}

export function insertMention(draft: Draft, insert: MentionInsert): { draft: Draft; caret: number } {
  const next = draft.text[insert.caret] ?? "";
  // Whitespace already after the caret is the separator; the caret steps over a space but stays on its line.
  const token = `@${insert.user.name}${/\s/.test(next) ? "" : " "}`;
  const text = draft.text.slice(0, insert.trigger.start) + token + draft.text.slice(insert.caret);
  return {
    draft: { text, mentions: [...draft.mentions, insert.user] },
    caret: insert.trigger.start + token.length + (next === " " ? 1 : 0),
  };
}

interface Hit {
  start: number;
  end: number;
  userId: UserId;
}

/** Finds each recorded mention's `@name` token in the text, without overlaps; a token the user deleted is dropped. */
function locateMentions(draft: Draft): Hit[] {
  const hits: Hit[] = [];
  // Longest names first, so "@Ann" never claims the front of "@Anna" and turns that mention into text.
  for (const mention of [...draft.mentions].sort((a, b) => b.name.length - a.name.length)) {
    const token = `@${mention.name}`;
    let from = 0;
    for (;;) {
      const start = draft.text.indexOf(token, from);
      if (start < 0) break;
      const end = start + token.length;
      if (!hits.some((hit) => start < hit.end && hit.start < end)) {
        hits.push({ start, end, userId: mention.userId });
        break;
      }
      from = start + 1;
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

/** `mentionTrigger`, except at the `@` of a picked mention: that is not a query any more. */
export function openTrigger(draft: Draft, caret: number): MentionTrigger | null {
  const trigger = mentionTrigger(draft.text, caret);
  if (trigger === null || locateMentions(draft).some((hit) => hit.start === trigger.start)) return null;
  return trigger;
}

/**
 * A mention is atomic: a caret that lands inside one moves to an edge. An arrow step (one off the
 * previous caret) carries on across it; a click goes to the nearer edge.
 */
export function snapCaret(draft: Draft, { from, to }: { from: number; to: number }): number {
  const hit = locateMentions(draft).find((h) => h.start < to && to < h.end);
  if (hit === undefined) return to;
  if (to === from - 1) return hit.start;
  if (to === from + 1) return hit.end;
  return to - hit.start < hit.end - to ? hit.start : hit.end;
}

/**
 * The typed value, corrected so that no edit leaves half a mention: text typed inside one goes after
 * it, and deleting or replacing part of one takes all of it.
 */
export function editText(draft: Draft, next: { text: string; caret: number }): { text: string; caret: number } {
  const old = draft.text;
  const maxSuffix = Math.min(old.length, next.text.length - next.caret);
  let suffix = 0;
  while (suffix < maxSuffix && old[old.length - 1 - suffix] === next.text[next.text.length - 1 - suffix]) suffix++;
  const maxPrefix = Math.min(old.length, next.text.length) - suffix;
  let prefix = 0;
  while (prefix < maxPrefix && old[prefix] === next.text[prefix]) prefix++;
  let from = prefix;
  let to = old.length - suffix;
  const inserted = next.text.slice(prefix, next.text.length - suffix);
  const cut = locateMentions(draft).filter((h) => from < h.end && to > h.start && (from > h.start || to < h.end));
  const [first] = cut;
  if (first === undefined) return next;
  if (from === to) {
    from = to = first.end;
  } else {
    from = Math.min(from, ...cut.map((h) => h.start));
    to = Math.max(to, ...cut.map((h) => h.end));
  }
  return { text: old.slice(0, from) + inserted + old.slice(to), caret: from + inserted.length };
}

function textSpan(text: string): CommentSpan[] {
  return text === "" ? [] : [{ type: "text", text }];
}

export function draftToBody(draft: Draft): CommentBody | null {
  const spans: CommentSpan[] = [];
  let cursor = 0;
  for (const hit of locateMentions(draft)) {
    spans.push(...textSpan(draft.text.slice(cursor, hit.start)), { type: "mention", userId: hit.userId });
    cursor = hit.end;
  }
  spans.push(...textSpan(draft.text.slice(cursor)));
  if (spans.every((span) => span.type === "text" && span.text.trim() === "")) return null;
  const parsed = CommentBodySchema.safeParse({ v: 1, spans });
  return parsed.success ? parsed.data : null;
}

export const COMMENT_MAX = COMMENT_LIMITS.maxChars;
const COUNT_FROM = COMMENT_MAX * 0.9;

export interface DraftProblem {
  /** "3,712 / 4,000", once the text is near the limit. */
  counter: string | null;
  /** Why the draft cannot be sent. */
  message: string | null;
}

/** Counts what the contract counts: the text, without the mention tokens. */
export function draftProblem(draft: Draft): DraftProblem {
  const hits = locateMentions(draft);
  const tokens = hits.reduce((sum, hit) => sum + hit.end - hit.start, 0);
  const length = draft.text.length - tokens;
  const format = (n: number) => n.toLocaleString("en-US");
  const { maxMentions } = COMMENT_LIMITS;
  // The span cap needs no check of its own: this many mentions cannot make that many spans.
  const tooMany = hits.length > maxMentions ? `Comments can mention up to ${maxMentions} people` : null;
  return {
    counter: length > COUNT_FROM ? `${format(length)} / ${format(COMMENT_MAX)}` : null,
    message: length > COMMENT_MAX ? `Comments can be up to ${format(COMMENT_MAX)} characters` : tooMany,
  };
}

/** Puts a draft that failed to send back, ahead of anything typed since. */
export function mergeDrafts(unsent: Draft, typed: Draft): Draft {
  if (typed.text === "" || typed.text === unsent.text) return unsent;
  return { text: `${unsent.text}\n${typed.text}`, mentions: [...unsent.mentions, ...typed.mentions] };
}

/** Turns stored spans back into editable text; a mention shows as `@name`. */
export function draftFromSpans(spans: readonly CommentSpan[], nameOf: (userId: UserId) => string): Draft {
  let text = "";
  const mentions: MentionRecord[] = [];
  for (const span of spans) {
    if (span.type === "text") {
      text += span.text;
    } else {
      const name = nameOf(span.userId);
      text += `@${name}`;
      mentions.push({ userId: span.userId, name });
    }
  }
  return { text, mentions };
}
