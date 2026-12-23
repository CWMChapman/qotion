// Narrowing helpers and schema labels shared by the API reference renderers.

export type Obj = Record<string, unknown>;

const REF_PREFIX = "#/components/schemas/";
const DEFS_PREFIX = "#/$defs/";
export const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

export function objOf(v: unknown, where: string): Obj {
  if (!isObj(v)) throw new Error(`gen-api-docs: ${where} is not an object`);
  return v;
}

export function listOf(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

export function textOf(v: unknown): string {
  return typeof v === "string" ? v : "";
}

export function refName(schema: unknown): string | undefined {
  if (!isObj(schema)) return undefined;
  const ref = schema["$ref"];
  if (typeof ref !== "string") return undefined;
  if (ref.startsWith(REF_PREFIX)) return ref.slice(REF_PREFIX.length);
  if (ref.startsWith(DEFS_PREFIX)) return ref.slice(DEFS_PREFIX.length);
  return undefined;
}

export function componentSchemas(spec: Obj): Obj {
  const components = isObj(spec["components"]) ? spec["components"] : {};
  return isObj(components["schemas"]) ? components["schemas"] : {};
}

/** Human label for a schema: a component name in code, or a plain JSON type. */
export function typeLabel(schema: unknown): string {
  const name = refName(schema);
  if (name !== undefined) return `\`${name}\``;
  if (!isObj(schema)) return "any";
  if (Array.isArray(schema["enum"])) return schema["enum"].map((v) => `\`${JSON.stringify(v)}\``).join(" \\| ");
  if (schema["type"] === "array") return `array of ${typeLabel(schema["items"])}`;
  if (typeof schema["type"] === "string") return schema["type"];
  const alternatives = schema["anyOf"] ?? schema["oneOf"];
  if (Array.isArray(alternatives)) return alternatives.map(typeLabel).join(" \\| ");
  return "any";
}

export function jsonBlock(value: unknown): string {
  return ["```json", JSON.stringify(value, null, 2), "```"].join("\n");
}
