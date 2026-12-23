import { z } from "zod";

export const OpenApiDocument = z
  .looseObject({
    openapi: z.string(),
    info: z.looseObject({ title: z.string(), version: z.string() }),
    paths: z.record(z.string(), z.unknown()),
  })
  .meta({ id: "OpenApiDocument", description: "OpenAPI 3.1 document for /api/v1" });
export type OpenApiDocument = z.infer<typeof OpenApiDocument>;
