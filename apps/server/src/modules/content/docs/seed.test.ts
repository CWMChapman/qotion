import * as Y from "yjs";
import { DOC_FRAGMENT } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { yDocToBlocks } from "./blocks/convert.ts";
import { seedDocState } from "./seed.ts";

describe("seedDocState", () => {
  it("is one root group holding one empty paragraph, and applying it twice adds nothing", () => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, seedDocState());
    Y.applyUpdate(doc, seedDocState());
    expect(doc.getXmlFragment(DOC_FRAGMENT).length).toBe(1);
    const blocks = yDocToBlocks(doc);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ id: "seed-block", type: "paragraph", content: [], children: [] });
  });
});
