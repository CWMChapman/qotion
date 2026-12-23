import { FileId } from "../ids.ts";

// Render-time allowlist. The scheme must start at character 0: leading whitespace or control
// characters are rejected outright because a URL parser would strip them before finding `javascript:`.
const DEL = 0x7f;
const FIRST_PRINTABLE = 0x20;
const MAX_URL_LENGTH = 2048;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < FIRST_PRINTABLE || code === DEL) return true;
  }
  return false;
}

const WEB_URL = /^https?:\/\/[^\s/?#\\]+/i;
const MAILTO_URL = /^mailto:\S/i;
const HTTPS_URL = /^https:\/\/[^\s/?#\\]+/i;
const FILE_PATH = /^\/api\/v1\/files\/([^/?#]+)$/;

function isPlain(value: string): boolean {
  return value.length > 0 && value.length <= MAX_URL_LENGTH && !hasControlChar(value);
}

/** True for http(s) and mailto links only; everything else (javascript:, data:, //host, relative) is false. */
export function isAllowedHref(value: string): boolean {
  return isPlain(value) && (WEB_URL.test(value) || MAILTO_URL.test(value));
}

/** True for an uploaded file path (`/api/v1/files/<FileId>`) or an https URL. */
export function isAllowedMediaUrl(value: string): boolean {
  if (!isPlain(value)) return false;
  if (HTTPS_URL.test(value)) return true;
  const id = FILE_PATH.exec(value)?.[1];
  return id !== undefined && FileId.safeParse(id).success;
}
