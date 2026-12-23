import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildTestApp } from "../../test/harness/app.ts";

const SELF = fileURLToPath(import.meta.url);
const SRC = fileURLToPath(new URL("..", import.meta.url));

function testFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return testFiles(full);
    // This file names ids in its own assertions; it must not satisfy its own gate.
    return entry.name.endsWith(".test.ts") && full !== SELF ? [full] : [];
  });
}

/** Same production-like config as the OpenAPI snapshot: the documented surface is what ships. */
const PROD_LIKE = {
  NODE_ENV: "production",
  APP_URL: "https://notes.example.test",
  TEST_AUTH: undefined,
  MAILER: "none",
  WEB_MODE: "off",
};

const Spec = z.looseObject({
  paths: z.record(z.string(), z.record(z.string(), z.unknown())),
});
const OperationId = z.looseObject({ operationId: z.string() });

describe("route coverage", () => {
  it("every operationId of the real app's spec has a describe(<id>) that drives inject()", async () => {
    const app = await buildTestApp({ full: { env: PROD_LIKE } });
    try {
      const spec = Spec.parse((await app.inject({ method: "GET", url: "/api/v1/openapi.json" })).json());
      const ids = Object.values(spec.paths).flatMap((item) =>
        Object.values(item).flatMap((op) => {
          const parsed = OperationId.safeParse(op);
          return parsed.success ? [parsed.data.operationId] : [];
        }),
      );
      expect(ids).toContain("getOpenApi");
      // Convention: a route's tests live in `describe("<operationId>")` and call inject().
      const sources = testFiles(SRC).map((file) => fs.readFileSync(file, "utf8"));
      const covered = (id: string): boolean => {
        const describes = new RegExp(`describe\\(\\s*["'\`]${id}["'\`]`);
        return sources.some((src) => describes.test(src) && src.includes(".inject("));
      };
      expect(ids.filter((id) => !covered(id))).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
