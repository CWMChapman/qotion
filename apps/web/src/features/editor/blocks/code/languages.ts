// The code block's language list. `id` is what the block stores; `grammar` is the highlight.js grammar for it.
// Stored values are free text (pasted Markdown, imports), so aliases are resolved and unknown ones kept as they are.

export interface CodeLanguage {
  id: string;
  name: string;
  grammar: string | null;
  aliases: readonly string[];
}

/** The grammar is the id's own unless given (`null` is no colouring). */
function language(id: string, name: string, extra: { aliases?: readonly string[]; grammar?: string | null } = {}): CodeLanguage {
  return { id, name, aliases: extra.aliases ?? [], grammar: extra.grammar === undefined ? id : extra.grammar };
}

export const CODE_LANGUAGES: readonly CodeLanguage[] = [
  language("text", "Plain text", { aliases: ["plaintext", "plain", "plain text", "txt"], grammar: null }),
  language("bash", "Bash", { aliases: ["sh", "zsh", "shellscript"] }),
  language("c", "C", { aliases: ["h"] }),
  language("cpp", "C++", { aliases: ["c++", "cc", "hpp"] }),
  language("csharp", "C#", { aliases: ["c#", "cs"] }),
  language("css", "CSS"),
  language("dart", "Dart"),
  language("diff", "Diff", { aliases: ["patch"] }),
  language("dockerfile", "Docker", { aliases: ["docker"] }),
  language("go", "Go", { aliases: ["golang"] }),
  language("graphql", "GraphQL", { aliases: ["gql"] }),
  language("html", "HTML", { aliases: ["htm", "vue", "svelte"], grammar: "xml" }),
  language("ini", "INI"),
  language("java", "Java"),
  language("javascript", "JavaScript", { aliases: ["js", "jsx", "mjs", "cjs", "node"] }),
  language("json", "JSON", { aliases: ["jsonc", "json5"] }),
  language("kotlin", "Kotlin", { aliases: ["kt", "kts"] }),
  language("lua", "Lua"),
  language("makefile", "Makefile", { aliases: ["make"] }),
  language("markdown", "Markdown", { aliases: ["md"] }),
  language("objectivec", "Objective-C", { aliases: ["objc", "objective-c"] }),
  language("perl", "Perl", { aliases: ["pl"] }),
  language("php", "PHP"),
  language("powershell", "PowerShell", { aliases: ["ps1", "pwsh"] }),
  language("python", "Python", { aliases: ["py"] }),
  language("r", "R"),
  language("ruby", "Ruby", { aliases: ["rb"] }),
  language("rust", "Rust", { aliases: ["rs"] }),
  language("scala", "Scala"),
  language("scss", "SCSS", { aliases: ["sass"] }),
  language("shell", "Shell session", { aliases: ["console"] }),
  language("sql", "SQL", { aliases: ["postgres", "postgresql", "mysql"] }),
  language("swift", "Swift"),
  language("toml", "TOML", { grammar: "ini" }),
  language("typescript", "TypeScript", { aliases: ["ts", "tsx"] }),
  language("xml", "XML", { aliases: ["svg"] }),
  language("yaml", "YAML", { aliases: ["yml"] }),
];

const BY_NAME = new Map(CODE_LANGUAGES.flatMap((entry) => [entry.id, ...entry.aliases].map((key) => [key, entry] as const)));

export function findLanguage(stored: string | undefined): CodeLanguage | undefined {
  const key = (stored ?? "").trim().toLowerCase();
  return BY_NAME.get(key === "" ? "text" : key);
}
