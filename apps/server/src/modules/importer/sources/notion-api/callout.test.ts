import { describe, expect, it } from "vitest";
import { loadPageBlocks } from "./blocks.ts";
import type { NotionClient } from "./client.ts";

const callout = (id: string, extra: object) => ({
  id,
  type: "callout",
  callout: { rich_text: [{ plain_text: id }], ...extra },
});

describe("Notion callout blocks", () => {
  it("maps the emoji, the colour (background or text) and the children", async () => {
    const pages: Record<string, unknown[]> = {
      root: [
        { ...callout("a", { icon: { type: "emoji", emoji: "🔥" }, color: "red_background" }), has_children: true },
        callout("b", { icon: { type: "external" }, color: "blue" }),
      ],
      a: [{ id: "child", type: "paragraph", paragraph: { rich_text: [] } }],
    };
    const client = { getBlockChildren: async (id: string) => pages[id] ?? [] } as unknown as NotionClient;

    const [first, second] = await loadPageBlocks(client, "root");

    expect(first).toMatchObject({ type: "callout", icon: "🔥", backgroundColor: "red", textColor: "default", children: [{ type: "paragraph" }] });
    expect(second).toMatchObject({ type: "callout", icon: "💡", backgroundColor: "default", textColor: "blue" });
  });
});
