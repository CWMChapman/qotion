import { type FilesValue, parseFilesValue } from "@tn/core/contracts";

/** The readable items of a `files` value; anything else is none. */
export function filesOf(v: unknown): FilesValue {
  return parseFilesValue(v) ?? [];
}

/** File names, as text: what search, sort, export and conversion to text use. */
export function filesText(v: unknown): string {
  return filesOf(v).map((item) => item.name).join(", ");
}
