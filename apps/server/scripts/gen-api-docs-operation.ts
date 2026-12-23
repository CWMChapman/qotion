import { isObj, jsonBlock, listOf, objOf, refName, textOf, typeLabel, type Obj } from "./gen-api-docs-schema.ts";

// Renders one operation: summary, parameters, request body, responses and examples.

const SKELETON_DEPTH = 4;

export interface Operation {
  path: string;
  method: string;
  op: Obj;
}

/** Example value for a request body: the schema's own example if it has one, else a skeleton of its shape. */
function skeleton(schema: unknown, schemas: Obj, depth: number): unknown {
  if (!isObj(schema) || depth > SKELETON_DEPTH) return null;
  if ("example" in schema) return schema["example"];
  const name = refName(schema);
  if (name !== undefined) return skeleton(schemas[name], schemas, depth + 1);
  if (isObj(schema["properties"])) {
    const out: Obj = {};
    for (const [key, child] of Object.entries(schema["properties"])) out[key] = skeleton(child, schemas, depth + 1);
    return out;
  }
  if (schema["type"] === "array") return [];
  if (schema["type"] === "string") return "";
  if (schema["type"] === "integer" || schema["type"] === "number") return 0;
  if (schema["type"] === "boolean") return false;
  return null;
}

function authLabel(security: unknown[], hasPin: boolean): string {
  if (security.length === 0) return "public";
  const bearer = security.some((entry) => isObj(entry) && "bearer" in entry);
  const base = bearer ? "session cookie or bearer token" : "session cookie";
  return hasPin ? `${base}, plus the account pin (\`X-TN-Account\`, \`X-TN-User\`)` : base;
}

function paramRows(parameters: unknown[]): string[] {
  return parameters.filter(isObj).map((p) => {
    const schema = p["schema"];
    const description = textOf(p["description"]) || textOf(isObj(schema) ? schema["description"] : undefined);
    const required = p["required"] === true ? "yes" : "no";
    return `| \`${textOf(p["name"])}\` | ${textOf(p["in"])} | ${required} | ${typeLabel(schema)} | ${description} |`;
  });
}

function requestSection(op: Obj, schemas: Obj): string[] {
  const body = objOf(op["requestBody"] ?? {}, "requestBody");
  const json = isObj(body["content"]) ? body["content"]["application/json"] : undefined;
  const schema = isObj(json) ? json["schema"] : undefined;
  if (schema === undefined) return [];
  const name = refName(schema) ?? "inline";
  return ["", `**Request body:** ${typeLabel(schema)} (${name})`, "", jsonBlock(skeleton(schema, schemas, 0))];
}

interface ResponseLine {
  status: string;
  body: string;
  note: string;
}

function responseLines(responses: Obj): ResponseLine[] {
  return Object.keys(responses)
    .sort()
    .map((status) => {
      const r = objOf(responses[status], `response ${status}`);
      const json = isObj(r["content"]) ? r["content"]["application/json"] : undefined;
      const schema = isObj(json) ? json["schema"] : undefined;
      return { status, body: schema === undefined ? "no body" : typeLabel(schema), note: textOf(r["description"]) };
    });
}

function examplesSection(responses: Obj): string[] {
  const out: string[] = [];
  for (const status of Object.keys(responses).sort()) {
    const r = objOf(responses[status], `response ${status}`);
    const json = isObj(r["content"]) ? r["content"]["application/json"] : undefined;
    if (!isObj(json) || !("example" in json) || status.startsWith("4") || status.startsWith("5")) continue;
    out.push("", `**Example response (${status}):**`, "", jsonBlock(json["example"]));
  }
  return out;
}

export function operationSection(entry: Operation, schemas: Obj): string[] {
  const { path, method, op } = entry;
  const parameters = listOf(op["parameters"]);
  const hasPin = parameters.some((p) => isObj(p) && p["name"] === "x-tn-account");
  const responses = objOf(op["responses"] ?? {}, `responses of ${method} ${path}`);
  const lines = [
    `### ${method.toUpperCase()} ${path}`,
    "",
    `- **operationId:** \`${textOf(op["operationId"])}\``,
    `- **Summary:** ${textOf(op["summary"])}`,
    `- **Auth:** ${authLabel(listOf(op["security"]), hasPin)}`,
    "",
    textOf(op["description"]),
  ];
  const rows = paramRows(parameters.filter((p) => isObj(p) && p["name"] !== "x-tn-account" && p["name"] !== "x-tn-user"));
  if (rows.length > 0) lines.push("", "| Name | In | Required | Type | Description |", "| --- | --- | --- | --- | --- |", ...rows);
  lines.push(...requestSection(op, schemas));
  lines.push("", "| Status | Body | Description |", "| --- | --- | --- |");
  for (const line of responseLines(responses)) lines.push(`| ${line.status} | ${line.body} | ${line.note} |`);
  lines.push(...examplesSection(responses));
  return [...lines, ""];
}
