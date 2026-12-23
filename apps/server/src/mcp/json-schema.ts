import { z } from "zod";

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * JSON Schema for an MCP tool's input or output, rooted at an object. `z.toJSONSchema` emits a schema with a
 * registered id (`.meta({ id })`) as `{ $ref: "#/$defs/<id>", $defs }`, which has no top-level `type`. The
 * referenced definition becomes the root; `$defs` keeps every definition, so internal references still resolve.
 */
export function rootJsonSchema(schema: z.ZodType): JsonRecord {
  const json: unknown = z.toJSONSchema(schema);
  if (!isRecord(json)) throw new Error("toJSONSchema did not return an object");
  const ref = json["$ref"];
  const defs = json["$defs"];
  if (typeof ref !== "string" || !isRecord(defs)) return json;
  const prefix = "#/$defs/";
  if (!ref.startsWith(prefix)) return json;
  const target = defs[ref.slice(prefix.length)];
  if (!isRecord(target)) return json;
  return { ...target, $schema: json["$schema"], $defs: defs };
}
