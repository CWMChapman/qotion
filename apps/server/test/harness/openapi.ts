import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { documentedOperations, type DocumentedOperation } from "../../src/http/route-doc.ts";

const METHODS = ["get", "put", "post", "delete", "patch"] as const;
const Paths = z.object({ paths: z.record(z.string(), z.record(z.string(), z.unknown())) });
const Operation = z.looseObject({ operationId: z.string().optional() });

const JsonContent = z.looseObject({
  schema: z.looseObject({ $ref: z.string().optional() }).optional(),
  example: z.unknown().optional(),
  examples: z.record(z.string(), z.unknown()).optional(),
});
const ResponseEntry = z.looseObject({
  content: z.record(z.string(), JsonContent).optional(),
});
const StrictOperation = z.looseObject({
  summary: z.string().optional(),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  security: z.array(z.unknown()).optional(),
  responses: z.record(z.string(), ResponseEntry).optional(),
});
type StrictOp = z.infer<typeof StrictOperation>;
type RespMap = NonNullable<StrictOp["responses"]>;

const underPrefix = (url: string, prefix: string): boolean => url === prefix || url.startsWith(`${prefix}/`);
const hasNonEmpty = (s: string | undefined): boolean => s !== undefined && s.trim().length > 0;
const hasItems = (a: readonly unknown[] | undefined): boolean => a !== undefined && a.length > 0;

function problemWith(op: DocumentedOperation): string | null {
  const hasExample = op.status === 204 || op.status === 302 || op.example !== undefined;
  if (op.binary === undefined && !hasExample) return "no 2xx example";
  if (op.binary !== undefined && op.binary.description.length === 0) return "no binary description";
  if (op.errors.length === 0) return "no documented (non-automatic) error";
  return null;
}

function strictMetadataProblems(spec: StrictOp): string[] {
  const out: string[] = [];
  if (!hasNonEmpty(spec.summary)) out.push("missing summary");
  if (!hasNonEmpty(spec.description)) out.push("missing description");
  if (!hasItems(spec.tags)) out.push("missing tags");
  if (!hasItems(spec.security)) out.push("missing security");
  return out;
}

function hasExample(json: z.infer<typeof JsonContent> | undefined, op: DocumentedOperation): boolean {
  if (op.example !== undefined || json?.example !== undefined) return true;
  return json?.examples !== undefined && Object.keys(json.examples).length > 0;
}

function strictSuccessProblems(responses: RespMap, op: DocumentedOperation): string[] {
  if (op.status === 204 || op.status === 302 || op.binary !== undefined) return [];
  const json = responses[String(op.status)]?.content?.["application/json"];
  const out: string[] = [];
  const ref = json?.schema?.$ref;
  if (ref === undefined || !ref.startsWith("#/components/schemas/")) out.push("missing 2xx $ref");
  if (!hasExample(json, op)) out.push("missing example");
  return out;
}

function strictErrorProblems(responses: RespMap): string[] {
  const out: string[] = [];
  if (!("401" in responses)) out.push("missing 401");
  if (!("429" in responses)) out.push("missing 429");
  for (const [status, entry] of Object.entries(responses)) {
    if (!status.startsWith("4") && !status.startsWith("5")) continue;
    if (entry.content?.["application/json"]?.schema?.$ref !== "#/components/schemas/ApiError") {
      out.push(`missing ApiError ref on ${status}`);
    }
  }
  return out;
}

function strictProblems(rawOp: unknown, op: DocumentedOperation): string[] {
  const spec = StrictOperation.parse(rawOp);
  const responses = spec.responses ?? {};
  return [
    ...strictMetadataProblems(spec),
    ...strictSuccessProblems(responses, op),
    ...strictErrorProblems(responses),
  ];
}

function checkMethod(label: string, rawOp: unknown, strict: boolean): string[] {
  const operationId = Operation.parse(rawOp).operationId;
  const op = operationId === undefined ? undefined : documentedOperations().get(operationId);
  if (op === undefined) return [`${label}: not declared with routeSchema()`];
  const problems: string[] = [];
  const problem = problemWith(op);
  if (problem !== null) problems.push(`${label}: ${problem}`);
  if (strict) {
    for (const itemProblem of strictProblems(rawOp, op)) problems.push(`${label}: ${itemProblem}`);
  }
  return problems;
}

/**
 * Every route registered under `prefix` (a URL path prefix, e.g. `/api/v1/workspaces`) has a `routeSchema`
 * operation, a 2xx example (or a binary description) and at least one documented non-automatic error.
 * With `{ strict: true }`, also checks OpenAPI summary, description, tags, security, 2xx named `$ref`,
 * example, 401/429 entries, and `ApiError` on every 4xx/5xx response.
 */
export function expectRoutesDocumented(
  app: FastifyInstance,
  prefix: string,
  opts?: { strict?: boolean },
): void {
  const { paths } = Paths.parse(app.swagger());
  const problems: string[] = [];
  const strict = opts?.strict === true;
  let seen = 0;
  for (const [template, item] of Object.entries(paths)) {
    // OpenAPI writes `/pages/{id}`; the route table writes `/pages/:id`. Compare on the literal prefix only.
    const url = template.replace(/\{(\w+)\}/g, ":$1");
    if (!underPrefix(url, prefix)) continue;
    for (const method of METHODS) {
      if (item[method] === undefined) continue;
      seen += 1;
      problems.push(...checkMethod(`${method.toUpperCase()} ${url}`, item[method], strict));
    }
  }
  if (seen === 0) problems.push(`no routes are registered under ${prefix}`);
  if (problems.length > 0) throw new Error(`Undocumented routes under ${prefix}:\n${problems.join("\n")}`);
}
