import type { PropertyDefParsed } from "@tn/core/contracts";
import { filesText, findOption, pickedOptions, textFromValue } from "../properties/index.ts";
import type { QueryRow, Schema } from "./types.ts";

const matchesText = (raw: unknown, needle: string): boolean => typeof raw === "string" && raw.toLowerCase().includes(needle);

function matchesPropertySearch(def: PropertyDefParsed, raw: unknown, needle: string): boolean {
  switch (def.type) {
    case "title":
    case "text":
      return textFromValue(raw).toLowerCase().includes(needle);
    case "files":
      return filesText(raw).toLowerCase().includes(needle);
    case "multi_select":
      return pickedOptions(def, raw).some((o) => o.name.toLowerCase().includes(needle));
    case "select":
    case "status": {
      if (typeof raw !== "string") return false;
      const opt = findOption(def, raw);
      return opt ? opt.name.toLowerCase().includes(needle) : false;
    }
    case "url":
    case "email":
    case "phone":
      return matchesText(raw, needle);
    default:
      return false;
  }
}

/** Case-insensitive substring search across title, text, select, status, url and file-name properties. */
export function matchesSearch(row: QueryRow, q: string, schema: Schema): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  for (const def of schema.values()) {
    if (matchesPropertySearch(def, row.props[def.id], needle)) return true;
  }
  return false;
}
