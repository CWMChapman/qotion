import { z } from "zod";

// Why a scheme check on the raw text and not `new URL()`: core compiles without DOM/Node globals, and the
// threat is the scheme. The scheme must start at character 0, so leading whitespace or control characters
// (which a URL parser would strip before finding `javascript:`) are rejected outright.
const DEL = 0x7f;
const FIRST_PRINTABLE = 0x20;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < FIRST_PRINTABLE || code === DEL) return true;
  }
  return false;
}

const HTTP_URL = /^https?:\/\/[^\s/?#]+/i;
const MAILTO_URL = /^mailto:\S/i;

function isSafeUrl(value: string): boolean {
  if (hasControlChar(value)) return false;
  return HTTP_URL.test(value) || MAILTO_URL.test(value);
}

export const SafeUrl = z
  .string()
  .min(1)
  .max(2048)
  .refine(isSafeUrl, { message: "URL scheme must be http:, https: or mailto:" })
  .meta({ id: "SafeUrl", description: "http(s) or mailto URL, at most 2048 characters" });
export type SafeUrl = z.infer<typeof SafeUrl>;
