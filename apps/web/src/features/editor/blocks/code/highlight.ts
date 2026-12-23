// Syntax colouring as ProseMirror decorations: the document is untouched, and nothing needs eval or WebAssembly (CSP).
import { createHighlightPlugin, type Parser } from "prosemirror-highlight";
import { createParser } from "prosemirror-highlight/lowlight";
import type { Plugin } from "prosemirror-state";
import { findLanguage } from "./languages.ts";

let parse: Parser | null = null;
let loading: Promise<void> | null = null;

async function load(): Promise<void> {
  try {
    const { lowlight } = await import("./grammars.ts");
    parse = createParser(lowlight);
  } catch (error) {
    loading = null; // offline before the chunk was cached: the next edit tries again
    throw error;
  }
}

const parser: Parser = (options) => {
  const grammar = findLanguage(options.language)?.grammar;
  if (grammar === undefined || grammar === null) return [];
  if (parse === null) return (loading ??= load());
  return parse({ ...options, language: grammar });
};

export function codeHighlightPlugin(): Plugin {
  return createHighlightPlugin({ parser, nodeTypes: ["codeBlock"] });
}
