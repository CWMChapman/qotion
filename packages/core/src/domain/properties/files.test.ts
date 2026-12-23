import { describe, expect, it } from "vitest";
import { type PropertyDef, PropertyDef as Def, parsePropertyValue, validatePropertyValue } from "../../contracts/index.ts";
import { coerceValue } from "./coerce.ts";
import { formatValue } from "./format.ts";
import { isEmptyValue } from "./compare.ts";

const id = "01950000-0000-7000-8000-000000000001";
const def = (type: "files" | "url" | "text"): PropertyDef => Def.parse({ v: 1, id, name: "P", type, config: {} });
const link = { kind: "link", url: "https://example.com/a.pdf", name: "a.pdf" };
const file = { kind: "file", fileId: "01950000-0000-7000-8000-000000000002", name: "b.png" };

describe("files property", () => {
  it("validates writes strictly and reads tolerantly", () => {
    expect(validatePropertyValue(def("files"), [file, link])).toEqual({ ok: true, value: [file, link] });
    expect(validatePropertyValue(def("files"), [{ ...link, url: "javascript:alert(1)" }]).ok).toBe(false);
    expect(parsePropertyValue(def("files"), [file, { kind: "later" }])).toEqual([file]);
  });

  it("is empty without items, reads as names and converts to and from a link", () => {
    expect(isEmptyValue(def("files"), [])).toBe(true);
    expect(isEmptyValue(def("files"), [link])).toBe(false);
    expect(formatValue(def("files"), [file, link], { zone: "UTC" })).toBe("b.png, a.pdf");
    expect(coerceValue(def("files"), def("url"), [file, link])).toBe(link.url);
    expect(coerceValue(def("url"), def("files"), link.url)).toEqual([{ kind: "link", url: link.url, name: link.url }]);
    expect(coerceValue(def("text"), def("files"), [{ text: "plain" }])).toBeNull();
  });
});
