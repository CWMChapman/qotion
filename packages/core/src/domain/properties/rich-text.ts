import type { RichText, RichTextSpan } from "@tn/core/contracts";

function isSpanWithText(item: unknown): item is Pick<RichTextSpan, "text"> {
  return typeof item === "object" && item !== null && "text" in item && typeof item.text === "string";
}

/** Extract plain text from a `RichText` array. */
export function plainText(rt: RichText): string {
  return rt.map((span) => span.text).join("");
}

/** Extract plain text from an unknown value (supports `RichText` arrays or plain strings). */
export function textFromValue(v: unknown): string {
  if (typeof v === "string") return v;
  if (!Array.isArray(v)) return "";
  let out = "";
  for (const item of v) {
    if (isSpanWithText(item)) out += item.text;
  }
  return out;
}

/** Build a `RichText` array from a plain string (`""` → `[]`). */
export function richTextFromPlain(s: string): RichText {
  return s === "" ? [] : [{ text: s }];
}
