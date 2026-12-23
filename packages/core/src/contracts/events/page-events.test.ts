import { describe, expect, it } from "vitest";
import wireHasChildren from "../__fixtures__/events/page.created/v1-has-children.json" with { type: "json" };
import { PageEvent } from "./v1.ts";

describe("page event wire fixtures", () => {
  it("page.created with hasChildren parses and keeps the flag", () => {
    for (const raw of wireHasChildren) expect(PageEvent.parse(raw)).toMatchObject({ event: "page.created", hasChildren: true });
  });
});
