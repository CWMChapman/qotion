import { describe, expect, it } from "vitest";
import { z } from "zod";
import { rootJsonSchema } from "./json-schema.ts";

describe("rootJsonSchema", () => {
  it("roots a schema with a registered id at its object definition", () => {
    const Named = z.strictObject({ name: z.string() }).meta({ id: "McpNamedInput" });
    const json = rootJsonSchema(Named);
    expect(json["type"]).toBe("object");
    expect(json["$ref"]).toBeUndefined();
    expect(json["properties"]).toMatchObject({ name: { type: "string" } });
  });

  it("keeps every definition so internal references still resolve", () => {
    const Inner = z.strictObject({ n: z.number() }).meta({ id: "McpInner" });
    const Outer = z.strictObject({ inner: Inner }).meta({ id: "McpOuter" });
    const json = rootJsonSchema(Outer);
    expect(json["type"]).toBe("object");
    expect(json["$defs"]).toHaveProperty("McpInner");
  });

  it("leaves an inline object schema unchanged", () => {
    const json = rootJsonSchema(z.object({ q: z.string() }));
    expect(json["type"]).toBe("object");
    expect(json["$defs"]).toBeUndefined();
  });
});
