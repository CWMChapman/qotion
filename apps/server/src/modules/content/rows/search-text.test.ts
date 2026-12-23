import { describe, expect, it } from "vitest";
import { OptionId, PropertyDef, PropertyId, type PropertyDefParsed } from "@tn/core/contracts";
import { SEARCH_PROPS_MAX_BYTES, rowSearchText } from "./search-text.ts";

const id = (n: number) => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;

const TITLE_ID = PropertyId.parse(id(1));
const SELECT_ID = PropertyId.parse(id(2));
const DATE_ID = PropertyId.parse(id(3));
const NUM_ID = PropertyId.parse(id(4));
const URL_ID = PropertyId.parse(id(5));
const DELETED_ID = PropertyId.parse(id(6));
const OPT_HIGH = OptionId.parse(id(10));

const LIVE_PROPS: PropertyDefParsed[] = [
  PropertyDef.parse({ v: 1, id: TITLE_ID, name: "Title", type: "title", config: {} }),
  PropertyDef.parse({
    v: 1,
    id: SELECT_ID,
    name: "Priority",
    type: "select",
    config: { options: [{ id: OPT_HIGH, name: "Urgent", color: "red" }] },
  }),
  PropertyDef.parse({ v: 1, id: DATE_ID, name: "Due", type: "date", config: {} }),
  PropertyDef.parse({ v: 1, id: NUM_ID, name: "Points", type: "number", config: { format: "number" } }),
  PropertyDef.parse({ v: 1, id: URL_ID, name: "Link", type: "url", config: {} }),
];

describe("rows/search-text", () => {
  it("extracts option name, ISO date, plain RichText, number, url, and excludes deleted properties", () => {
    const text = rowSearchText(
      {
        props: {
          [TITLE_ID]: [{ text: "Ship " }, { text: "v1", bold: true }],
          [SELECT_ID]: OPT_HIGH,
          [DATE_ID]: { start: "2026-12-09" },
          [NUM_ID]: 42,
          [URL_ID]: "https://example.com/spec",
          [DELETED_ID]: [{ text: "ShouldNotAppear" }],
        },
      },
      LIVE_PROPS,
    );

    expect(text).toContain("Ship v1");
    expect(text).toContain("Urgent");
    expect(text).toContain("2026-12-09");
    expect(text).toContain("42");
    expect(text).toContain("https://example.com/spec");
    expect(text).not.toContain("ShouldNotAppear");
    expect(text).not.toContain(OPT_HIGH);
  });

  it("skips created/edited properties even if a value is left behind", () => {
    const computed = PropertyDef.parse({ v: 1, id: DELETED_ID, name: "Created", type: "created_time", config: {} });
    const text = rowSearchText({ props: { [DELETED_ID]: { start: "2026-12-09" } } }, [computed]);
    expect(text).toBe("");
  });

  it("caps output at 64 KiB", () => {
    const huge = "a".repeat(80_000);
    const text = rowSearchText({ props: { [TITLE_ID]: [{ text: huge }] } }, LIVE_PROPS);
    expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(SEARCH_PROPS_MAX_BYTES);
  });
});
