// File names inside an export: readable, valid on Windows, macOS and Linux, and unique within their folder.

const MAX_NAME = 80;
/** Windows refuses these names, with or without an extension. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

const isControl = (ch: string): boolean => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f;

/** A title as one path segment: never empty, never `.` or `..`, no separators. */
export function safeName(title: string): string {
  const cleaned = [...title].map((ch) => (isControl(ch) || '/\\:*?"<>|'.includes(ch) ? " " : ch)).join("");
  const short = [...cleaned.replace(/\s+/g, " ").trim()].slice(0, MAX_NAME).join("");
  const name = short.replace(/^[.\s]+|[.\s]+$/g, "");
  if (name === "") return "Untitled";
  return RESERVED.test(name) ? `${name}_` : name;
}

/** Splits `photo.png` into its name and `.png`; a long "extension" is part of the name. */
export function splitExtension(file: string): { base: string; ext: string } {
  const m = /^(.+)(\.[A-Za-z0-9]{1,8})$/.exec(file);
  return m === null ? { base: file, ext: "" } : { base: m[1] ?? file, ext: m[2] ?? "" };
}

/** Hands out names, adding ` 2`, ` 3`… to one already taken in its folder (ignoring case, as macOS and Windows do). */
export function createNamer(): (folder: string, title: string) => string {
  const taken = new Set<string>();
  const next = new Map<string, number>();
  return (folder, title) => {
    const base = `${folder}${safeName(title)}`;
    const key = base.normalize("NFC").toLowerCase();
    let n = next.get(key) ?? 1;
    let path = n === 1 ? base : `${base} ${n}`;
    while (taken.has(path.normalize("NFC").toLowerCase())) {
      n += 1;
      path = `${base} ${n}`;
    }
    next.set(key, n + 1);
    taken.add(path.normalize("NFC").toLowerCase());
    return path;
  };
}

/** The link from the file at `from` to the file at `to`, both paths from the archive's root. */
export function relativeLink(from: string, to: string): string {
  const source = from.split("/").slice(0, -1);
  const target = to.split("/");
  let shared = 0;
  while (shared < source.length && shared < target.length - 1 && source[shared] === target[shared]) shared += 1;
  const up = source.slice(shared).map(() => "..");
  return [...up, ...target.slice(shared)].map((part) => encodeURIComponent(part).replace(/[()'*!]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join("/");
}
