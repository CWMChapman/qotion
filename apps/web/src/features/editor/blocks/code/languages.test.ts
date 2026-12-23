import { describe, expect, it } from "vitest";
import { codeText } from "./codeBlock.ts";
import { lowlight } from "./grammars.ts";
import { CODE_LANGUAGES, findLanguage } from "./languages.ts";

describe("code languages", () => {
  it.each([
    ["", "text"],
    ["JS", "javascript"],
    ["tsx", "typescript"],
    ["c++", "cpp"],
    ["yml", "yaml"],
    ["ini", "ini"],
    ["toml", "toml"],
    ["mermaid", undefined],
  ])("resolves the stored value %j", (stored, id) => {
    expect(findLanguage(stored)?.id).toBe(id);
  });

  it("has a registered grammar for every coloured language", () => {
    const missing = CODE_LANGUAGES.filter(({ grammar }) => grammar !== null && !lowlight.registered(grammar));
    expect(missing).toEqual([]);
  });

  it("copies the text of the block's content", () => {
    expect(codeText([{ type: "text", text: "a\n" }, { type: "text", text: "b" }])).toBe("a\nb");
    expect(codeText("plain")).toBe("plain");
    expect(codeText(undefined)).toBe("");
  });
});
