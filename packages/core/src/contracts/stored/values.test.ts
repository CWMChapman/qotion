import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  DEFAULT_THEME,
  DateValue,
  Instant,
  PropertyDef,
  RichText,
  SafeUrl,
  parsePropertyDef,
  parsePropertyValue,
  parseStoredThemePrefs,
  parseThemePrefs,
  stampTheme,
  validatePropertyValue,
} from "../index.ts";
import propertyDefV1Computed from "../__fixtures__/property-def/v1-computed.json" with { type: "json" };
import unstampedBlue from "../__fixtures__/theme-prefs/v1-unstamped-blue.json" with { type: "json" };

const PROP = "112bd22a-7832-8573-a203-23d59e4e88c6";
const OPTION = "7d939f6b-be67-8f51-9fe9-059575fc53fb";

describe("SafeUrl", () => {
  it.each([
    ["https://example.com/post/42", true],
    ["http://example.com/a b", true],
    ["HTTPS://EXAMPLE.COM", true],
    ["mailto:team@example.com", true],
    ["javascript:alert(1)", false],
    [" javascript:alert(1)", false],
    ["data:text/html,<script>alert(1)</script>", false],
    ["https://exa\nmple.com", false],
    ["https://", false],
    ["ftp://example.com", false],
    ["", false],
    [`https://example.com/${"a".repeat(2048)}`, false],
  ])("%j → %s", (url, ok) => {
    expect(SafeUrl.safeParse(url).success).toBe(ok);
  });
});

describe("Instant", () => {
  it.each([
    ["2026-11-29T12:30:00.000Z", true],
    ["2026-11-29T12:30:00Z", false],
    ["2026-11-29T12:30:00.5Z", false],
    ["2026-11-29T12:30:00.123456789Z", false],
    ["2026-11-29 12:30:00Z", false],
    ["2026-11-29T12:30:00+05:30", false],
    ["2026-11-29T12:30Z", false],
  ])("%s → %s", (value, ok) => {
    expect(Instant.safeParse(value).success).toBe(ok);
  });
});

describe("DateValue", () => {
  it.each([
    ["date only", { start: "2026-12-01" }, true],
    ["date range", { start: "2026-12-01", end: "2026-12-07" }, true],
    ["same-day range", { start: "2026-12-01", end: "2026-12-01" }, true],
    ["instant with zone", { start: "2026-12-01T12:30:00.000Z", zone: "Asia/Kolkata" }, true],
    ["instant range", { start: "2026-12-01T12:30:00.000Z", end: "2026-12-01T12:30:00.000Z" }, true],
    ["non-canonical instant", { start: "2026-12-01T12:30:00Z" }, false],
    ["not an IANA zone", { start: "2026-12-01T12:30:00.000Z", zone: "Not/AZone!!" }, false],
    ["invalid calendar day", { start: "2026-02-30" }, false],
    ["mixed kinds", { start: "2026-12-01", end: "2026-12-02T00:00:00Z" }, false],
    ["end before start (days)", { start: "2026-12-07", end: "2026-12-01" }, false],
    ["end before start (instants)", { start: "2026-12-01T12:30:00Z", end: "2026-12-01T12:29:59.999Z" }, false],
    ["zone on date-only", { start: "2026-12-01", zone: "Asia/Kolkata" }, false],
  ])("%s → %s", (_name, value, ok) => {
    expect(DateValue.safeParse(value).success).toBe(ok);
  });

  it("the reader accepts any instant precision and drops a bad zone instead of failing", () => {
    const d = (value: unknown) => parsePropertyValue(PropertyDef.parse({ v: 1, id: PROP, name: "D", type: "date", config: {} }), value);
    expect(d({ start: "2026-12-01T12:30:00Z", end: "2026-12-01T12:30:00.5Z" })).toEqual({ start: "2026-12-01T12:30:00.000Z", end: "2026-12-01T12:30:00.500Z" });
    expect(DateValue.safeParse(d({ start: "2026-12-01T12:30:00Z" })).success).toBe(true);
    expect(d({ start: "2026-12-01T12:30:00.000Z", zone: "Not/AZone!!" })).toEqual({ start: "2026-12-01T12:30:00.000Z" });
    expect(d({ start: "garbage" })).toBeNull();
  });
});

describe("RichText", () => {
  it.each([
    [2_000, true],
    [2_001, false],
  ])("%i spans → %s", (count, ok) => {
    expect(RichText.safeParse(Array.from({ length: count }, () => ({ text: "x" }))).success).toBe(ok);
  });

  it("rejects an unsafe href", () => {
    expect(RichText.safeParse([{ text: "x", href: "javascript:alert(1)" }]).success).toBe(false);
  });
});

describe("PropertyDef option configs (strict)", () => {
  const A = OPTION;
  const B = "c28373dc-6ad2-8aac-aaec-6da3b940d3c0";
  const options = [A, B].map((id) => ({ id, name: id.slice(-2), color: "gray" }));
  const groups = (to: string[], inProgress: string[], complete: string[]) => [
    { id: "to_do", name: "To-do", optionIds: to },
    { id: "in_progress", name: "Doing", optionIds: inProgress },
    { id: "complete", name: "Done", optionIds: complete },
  ];
  const select = (opts: unknown[]) => ({ v: 1, id: PROP, name: "S", type: "select", config: { options: opts } });
  const status = (config: Record<string, unknown>) => ({ v: 1, id: PROP, name: "S", type: "status", config: { options, ...config } });

  it.each([
    ["distinct select options", select(options), true],
    ["duplicate select option ids", select([options[0], options[0]]), false],
    ["status groups partition options", status({ groups: groups([A], [B], []) }), true],
    ["option in no group", status({ groups: groups([A], [], []) }), false],
    ["option in two groups", status({ groups: groups([A, B], [B], []) }), false],
    ["group lists an unknown option", status({ groups: groups([A], [B], ["7d939f6b-be67-8f51-9fe9-059575fc53fc"]) }), false],
    ["default option is an option", status({ groups: groups([A], [B], []), defaultOptionId: B }), true],
    ["default option outside options", status({ groups: groups([A], [B], []), defaultOptionId: "7d939f6b-be67-8f51-9fe9-059575fc53fc" }), false],
  ])("%s → %s", (_name, raw, ok) => {
    expect(PropertyDef.safeParse(raw).success).toBe(ok);
  });

  it("the tolerant reader still reads an inconsistent config", () => {
    expect(parsePropertyDef(select([options[0], options[0]])).type).toBe("select");
  });
});

describe("parsePropertyDef", () => {
  const def = (type: string, config: unknown) => ({ v: 1, id: PROP, name: "Prop", type, config });

  it.each([
    ["unknown type", def("hologram", {}), { type: "unknown", rawType: "hologram" }],
    [
      "unknown option colour",
      def("select", { options: [{ id: OPTION, name: "A", color: "teal" }] }),
      { type: "select", config: { options: [{ id: OPTION, name: "A", color: "default" }] } },
    ],
    ["unknown number format", def("number", { format: "euro" }), { type: "number", config: { format: "number" } }],
    ["missing number format", def("number", {}), { type: "number", config: { format: "number" } }],
    ["known type, broken config", def("select", { options: "x" }), { type: "unknown", rawType: "select" }],
  ])("%s", (_name, raw, expected) => {
    expect(parsePropertyDef(raw)).toMatchObject(expected);
  });

  it("keeps the raw document on an unknown def", () => {
    const raw = def("hologram", { limit: 1 });
    expect(parsePropertyDef(raw)).toEqual({ v: 1, id: PROP, name: "Prop", type: "unknown", rawType: "hologram", raw });
  });

  it("re-reads an unknown def one level only, and an unreadable raw stays unknown", () => {
    const base = { v: 1, id: PROP, name: "Prop", type: "unknown" };
    expect(parsePropertyDef({ ...base, rawType: "x", raw: 42 })).toMatchObject({ type: "unknown", raw: 42 });
    let deep: unknown = def("hologram", {});
    for (let i = 0; i < 20_000; i++) deep = { ...base, raw: deep };
    expect(parsePropertyDef(deep)).toMatchObject({ type: "unknown", id: PROP });
  });

  it.each([
    ["missing id", { v: 1, name: "x", type: "text", config: {} }],
    ["bad v", { v: 2, id: PROP, name: "x", type: "text", config: {} }],
    ["not an object", 42],
  ])("%s → throws", (_name, raw) => {
    expect(() => parsePropertyDef(raw)).toThrow();
  });
});

describe("parsePropertyValue", () => {
  const def = (type: string, config: unknown) => PropertyDef.parse({ v: 1, id: PROP, name: "P", type, config });
  const select = def("select", { options: [] });
  const number = def("number", { format: "number" });
  const formula = def("formula", { formulaVersion: 1, expression: "1" });
  const checkbox = def("checkbox", {});

  const title = def("title", {});

  it("a bad span degrades itself, not the whole title", () => {
    const raw = [{ text: "hello" }, { text: "x", href: "notion://x" }, { text: "y", underline: true, bold: "yes" }, { href: "https://a.b" }];
    expect(parsePropertyValue(title, raw)).toEqual([{ text: "hello" }, { text: "x" }, { text: "y", underline: true }]);
    expect(parsePropertyValue(title, { text: "x" })).toBeNull();
  });

  it.each([
    { name: "select id", d: select, raw: OPTION, expected: OPTION },
    { name: "select name (not an id)", d: select, raw: "Maple Hall", expected: null },
    { name: "number", d: number, raw: 42, expected: 42 },
    { name: "number as string", d: number, raw: "42", expected: null },
    { name: "formula is never stored", d: formula, raw: 3, expected: null },
    { name: "checkbox", d: checkbox, raw: true, expected: true },
    { name: "checkbox wrong type", d: checkbox, raw: "yes", expected: null },
  ])("$name", ({ d, raw, expected }) => {
    expect(parsePropertyValue(d, raw)).toEqual(expected);
  });
});

describe("parseThemePrefs", () => {
  it.each([
    ["bad mode only", { v: 1, mode: "x", accent: "teal", level: "l2" }, { v: 1, mode: "system", accent: "teal", level: "l2" }],
    ["unknown accent", { v: 1, mode: "dark", accent: "magenta", level: "l3" }, { v: 1, mode: "dark", accent: "neutral", level: "l3" }],
    ["empty object", {}, DEFAULT_THEME],
    ["garbage string", "garbage", DEFAULT_THEME],
    ["null", null, DEFAULT_THEME],
  ])("%s", (_name, raw, expected) => {
    expect(parseThemePrefs(raw)).toEqual(expected);
  });
});

describe("parseStoredThemePrefs", () => {
  it.each(unstampedBlue)("reads an unstamped blue as neutral and a stamped one as chosen ($mode)", (stored) => {
    expect(parseStoredThemePrefs(stored)).toEqual({ ...stored, accent: "neutral" });
    expect(parseStoredThemePrefs(stampTheme(stored))).toEqual(stored);
  });
});

describe("computed property types", () => {
  const TYPES = ["created_time", "last_edited_time", "created_by", "last_edited_by"] as const;
  const def = (type: (typeof TYPES)[number]) => PropertyDef.parse({ v: 1, id: PROP, name: "Meta", type, config: {} });

  it.each(TYPES)("%s rejects every non-null value and reads stored leftovers as null", (type) => {
    for (const raw of ["2026-12-10T00:00:00.000Z", { start: "2026-12-10" }, OPTION, true]) {
      expect(validatePropertyValue(def(type), raw)).toMatchObject({ ok: false, reason: "FORMULA_NOT_WRITABLE" });
      expect(parsePropertyValue(def(type), raw)).toBeNull();
    }
  });

  // The previous release's reader: a union without the new types, falling back to "unknown" with the raw def kept.
  it.each(propertyDefV1Computed)("$type reads as unknown through the previous release's def union", (raw) => {
    const types = ["title", "text", "number", "select", "status", "date", "url", "checkbox", "formula"] as const;
    const oldUnion = z.discriminatedUnion("type", types.map((t) => z.looseObject({ type: z.literal(t) })) as [z.ZodObject<{ type: z.ZodLiteral<string> }>]);
    const known = oldUnion.safeParse(raw);
    const read = known.success ? known.data : { v: 1, id: raw.id, name: raw.name, type: "unknown", rawType: raw.type, raw };
    expect(read).toMatchObject({ type: "unknown", rawType: raw.type, raw });
    // A copy written by the old reader still holds the raw def, so the current reader recovers it unchanged.
    expect(parsePropertyDef(JSON.parse(JSON.stringify(read)))).toEqual(raw);
  });
});
