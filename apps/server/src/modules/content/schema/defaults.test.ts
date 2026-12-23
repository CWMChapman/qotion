import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { OptionId, PropertyId, ViewConfig, ViewId } from "@tn/core/contracts";
import { z } from "zod";
import { API_TAGS, routeSchema } from "../../../http/route-doc.ts";
import { defaultPropertyConfig, defaultTableViewConfig, defaultViewConfig, titlePropertyDef } from "./defaults.ts";

describe("schema/defaults", () => {
  it("builds default status config with 3 options in 3 groups and valid defaultOptionId", () => {
    let n = 0;
    const newId = () => `01950000-0000-7000-8000-0000000000${String(++n).padStart(2, "0")}`;
    const cfg = defaultPropertyConfig("status", newId);
    expect("options" in cfg && "groups" in cfg && "defaultOptionId" in cfg).toBe(true);
    if (!("options" in cfg && "groups" in cfg && "defaultOptionId" in cfg)) return;
    expect(cfg.options).toHaveLength(3);
    expect(cfg.groups.map((g) => g.id)).toEqual(["to_do", "in_progress", "complete"]);
    const ids = cfg.options.map((o) => o.id);
    expect(new Set(ids).size).toBe(3);
    expect(cfg.defaultOptionId).toBe(ids[0]);
    expect(OptionId.safeParse(cfg.defaultOptionId).success).toBe(true);
  });

  it("builds default select, number, and table view passing strict ViewConfig", () => {
    expect(defaultPropertyConfig("select", randomUUID)).toEqual({ options: [] });
    expect(defaultPropertyConfig("number", randomUUID)).toEqual({ format: "number" });
    const titleId = PropertyId.parse(randomUUID());
    const viewId = ViewId.parse(randomUUID());
    const def = titlePropertyDef(titleId);
    expect(def.type).toBe("title");
    const table = defaultTableViewConfig(viewId, titleId);
    expect(ViewConfig.parse(table).visible).toEqual([titleId]);
    const board = defaultViewConfig({ id: viewId, name: "Board", type: "board", properties: [def] });
    expect(ViewConfig.parse(board)).toMatchObject({
      type: "board",
      cardPreview: { type: "page_content" },
      colorColumns: true,
      cardSize: "medium",
    });
    expect(table).not.toHaveProperty("cardPreview");
    expect(defaultViewConfig({ id: viewId, name: "List", type: "list", properties: [def] })).not.toHaveProperty("cardPreview");
    for (const type of ["created_time", "last_edited_time", "created_by", "last_edited_by"] as const) {
      expect(defaultPropertyConfig(type, randomUUID)).toEqual({});
    }
  });

  it("declares API_TAGS.databases and accepts routeSchema with tag databases", () => {
    expect(typeof API_TAGS["databases"]).toBe("string");
    expect(API_TAGS["databases"]?.length).toBeGreaterThan(0);
    const schema = routeSchema({
      operationId: "databasesTagProbe",
      summary: "Probe databases tag",
      description: "Verifies that routeSchema accepts the databases tag in API_TAGS.",
      tags: ["databases"],
      auth: "session",
      response: {
        status: 200,
        schema: z.object({ ok: z.boolean() }).meta({ id: "DatabasesTagProbe" }),
        description: "Probe response",
        example: { ok: true },
      },
      errors: ["NOT_FOUND"],
    });
    expect(schema.tags).toEqual(["databases"]);
  });

  it("enforces that systemCtx is never imported in modules/content/** except allowed files", () => {
    const contentDir = path.resolve(import.meta.dirname, "..");
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
          const text = fs.readFileSync(full, "utf8");
          if (text.includes("systemCtx")) hits.push(path.relative(contentDir, full));
        }
      }
    };
    walk(contentDir);
    for (const hit of hits) {
      expect(hit === "embeds/job-ctx.ts" || hit.startsWith("pages/")).toBe(true);
    }
  });
});
