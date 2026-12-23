import { describe, expect, it } from "vitest";
import { checkApiDocs, renderApiDocs } from "../../scripts/gen-api-docs.ts";

const SPEC = {
  openapi: "3.1.0",
  info: { title: "Qotion API", version: "1" },
  tags: [{ name: "meta", description: "API metadata and documentation" }],
  paths: {
    "/api/v1/items/{id}": {
      get: {
        operationId: "getItem",
        summary: "Get an item",
        description: "Returns one item by id.",
        tags: ["meta"],
        security: [{ session: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": {
            description: "The item",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Item" },
                example: { id: "item-1", name: "First" },
              },
            },
          },
          "415": {
            description: "UNSUPPORTED_MEDIA_TYPE",
            content: { "application/json": { schema: { $ref: "#/components/schemas/ApiError" } } },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      Item: {
        type: "object",
        properties: { id: { type: "string" }, name: { type: "string" } },
      },
      ApiError: { type: "object" },
    },
  },
};

describe("renderApiDocs", () => {
  const rendered = renderApiDocs(SPEC);

  it("renders the operation heading, operationId, auth and an example JSON block", () => {
    expect(rendered).toContain("### GET /api/v1/items/{id}");
    expect(rendered).toContain("`getItem`");
    expect(rendered).toContain("- **Auth:** session cookie");
    expect(rendered).toContain("```json\n{\n  \"id\": \"item-1\",\n  \"name\": \"First\"\n}\n```");
  });

  it("renders one section per tag and the parameter table", () => {
    expect(rendered).toContain("## meta");
    expect(rendered).toContain("| `id` | path | yes | string |");
  });

  it("renders the error table from ERROR_STATUS and the response codes", () => {
    expect(rendered).toContain("| `UNSUPPORTED_MEDIA_TYPE` | 415 |");
    expect(rendered).toContain("| `NOT_FOUND` | 404 |");
    expect(rendered).toContain("| 415 | `ApiError` | UNSUPPORTED_MEDIA_TYPE |");
  });

  it("is deterministic for the same input", () => {
    expect(renderApiDocs(structuredClone(SPEC))).toBe(rendered);
  });

  it("checkApiDocs accepts the rendering and rejects a one-character edit", () => {
    expect(checkApiDocs(SPEC, rendered)).toBe(true);
    const edited = rendered.replace("e", "E");
    expect(edited).not.toBe(rendered);
    expect(checkApiDocs(SPEC, edited)).toBe(false);
  });

  it("refuses a structurally broken spec", () => {
    expect(() => renderApiDocs({ paths: "nope" })).toThrow();
  });
});
