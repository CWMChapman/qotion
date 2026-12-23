import { ERROR_STATUS } from "@tn/core/contracts";
import { operationSection, type Operation } from "./gen-api-docs-operation.ts";
import { componentSchemas, isObj, listOf, objOf, textOf, type Obj } from "./gen-api-docs-schema.ts";

// The document-level sections: authentication and errors, then operations grouped by tag.

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

/** Operations in path order, then the fixed method order. */
export function operations(spec: Obj): Operation[] {
  const paths = objOf(spec["paths"] ?? {}, "paths");
  const out: Operation[] = [];
  for (const path of Object.keys(paths).sort()) {
    const item = objOf(paths[path], `path ${path}`);
    for (const method of METHODS) {
      const op = item[method];
      if (op !== undefined) out.push({ path, method, op: objOf(op, `${method} ${path}`) });
    }
  }
  return out;
}

/** Tags in declared order, then any tag used by an operation but not declared. */
function tagOrder(spec: Obj, ops: ReturnType<typeof operations>): Array<{ name: string; description: string }> {
  const declared = listOf(spec["tags"]).filter(isObj).map((t) => ({
    name: textOf(t["name"]),
    description: textOf(t["description"]),
  }));
  const names = new Set(declared.map((t) => t.name));
  for (const { op } of ops) {
    for (const tag of listOf(op["tags"])) {
      if (typeof tag === "string" && !names.has(tag)) {
        names.add(tag);
        declared.push({ name: tag, description: "" });
      }
    }
  }
  return declared;
}

export function authSection(spec: Obj): string[] {
  const schemes = isObj(spec["components"]) && isObj(spec["components"]["securitySchemes"]) ? spec["components"]["securitySchemes"] : {};
  const session = isObj(schemes["session"]) ? textOf(schemes["session"]["name"]) : "";
  const codes = Object.entries(ERROR_STATUS)
    .sort(([a, sa], [b, sb]) => sa - sb || a.localeCompare(b))
    .map(([code, status]) => `| \`${code}\` | ${status} |`);
  return [
    "## Authentication",
    "",
    `- **Session cookie:** \`${session}\`, set by sign-in and sent by the browser. Tokens never reach JavaScript.`,
    "- **Account pin:** routes that act as a user send `X-TN-Account` (device account index 0-4) and `X-TN-User` (the user that index must still hold). A missing or stale pin is rejected before the handler runs.",
    "- **Bearer token:** routes marked `session cookie or bearer token` also accept `Authorization: Bearer <token>`.",
    "- **Origin and JSON rule:** every non-GET request must come from the app's own origin (otherwise 403 `ORIGIN_REJECTED`) and send a JSON `Content-Type` (otherwise 415 `UNSUPPORTED_MEDIA_TYPE`). Bodies over the server limit get 413 `PAYLOAD_TOO_LARGE`.",
    "",
    "### Errors",
    "",
    "Every non-2xx response has the body `ApiError`: `{ \"error\": { \"code\", \"message\", \"requestId\"? } }`. Clients branch on `code`, never on `message`.",
    "",
    "| Code | HTTP status |",
    "| --- | --- |",
    ...codes,
    "",
  ];
}

export function tagSections(spec: Obj, ops: ReturnType<typeof operations>): string[] {
  const out: string[] = [];
  for (const tag of tagOrder(spec, ops)) {
    const mine = ops.filter(({ op }) => listOf(op["tags"])[0] === tag.name);
    if (mine.length === 0) continue;
    out.push(`## ${tag.name}`, "");
    if (tag.description !== "") out.push(tag.description, "");
    const schemas = componentSchemas(spec);
    for (const entry of mine) out.push(...operationSection(entry, schemas));
  }
  return out;
}
