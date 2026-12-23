import { describe, expect, it } from "vitest";
import { MCP_TOOL_SCHEMAS, UNTRUSTED_NOTICE } from "../index.ts";

const ID = "01950000-0000-7000-8000-000000000030";

describe("view settings contracts", () => {
  const create = MCP_TOOL_SCHEMAS.create_view.input;
  const update = MCP_TOOL_SCHEMAS.update_view.input;
  const base = { database_id: ID, name: "Board", type: "board" };

  it("group_by takes a property ref or { property, hide_empty, sort }", () => {
    expect(create.safeParse({ ...base, group_by: "Stage" }).success).toBe(true);
    expect(create.safeParse({ ...base, group_by: { property: "Stage", hide_empty: true, sort: "descending" } }).success).toBe(true);
    expect(create.safeParse({ ...base, group_by: { property: "Stage", sort: "by_count" } }).success).toBe(false);
    expect(update.safeParse({ view_id: ID, group_by: { property: "Stage", extra: 1 } }).success).toBe(false);
  });

  it("accepts the stored quick-filter operators, card settings and widths within 32 to 2000 px", () => {
    const ok = { quick_filters: [{ property: "Stage", operator: "enum_is" }], card_layout: "compact", card_size: "small", widths: { Name: 32 } };
    expect(create.safeParse({ ...base, ...ok }).success).toBe(true);
    expect(update.safeParse({ view_id: ID, date_property: "Due", ...ok }).success).toBe(true);
    expect(create.safeParse({ ...base, quick_filters: [{ property: "Stage", operator: "string_is" }] }).success).toBe(false);
    expect(create.safeParse({ ...base, widths: { Name: 31 } }).success).toBe(false);
    expect(create.safeParse({ ...base, card_size: "huge" }).success).toBe(false);
  });

  it("fetch output carries a view's full settings", () => {
    const view = {
      id: ID,
      name: "Board",
      type: "board",
      sorts: [{ property: "Due", direction: "ascending" }],
      group_by: { property: "Stage", hide_empty: false, sort: "manual" },
      visible_properties: ["Name"],
      widths: { Name: 200 },
      quick_filters: [{ property: "State", operator: "status_is_group" }],
      card_layout: "default",
    };
    const out = { id: ID, type: "database", title: "T", url: "http://x.test/p", workspace_id: ID, views: [view] };
    expect(MCP_TOOL_SCHEMAS.fetch.output.safeParse(out).success).toBe(false); // the notice is required
    const parsed = MCP_TOOL_SCHEMAS.fetch.output.parse({ ...out, notice: UNTRUSTED_NOTICE });
    expect(parsed).toMatchObject({ views: [view] });
  });
});
