import { type FilterRule, type FilterValue, type OptionId, type PropertyDefParsed, PropertyId, parsePropertyDef, type UserId, ViewConfig, type ViewId, parseViewConfig, serializeViewConfig } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { schemaOf } from "@tn/core/domain";
import { RULE_OPERATORS, freshRule, retarget } from "./ruleHelpers.ts";

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const PROP = uid(20) as PropertyId;
const BASE = parseViewConfig({ v: 1, id: uid(40) as ViewId, name: "Table", type: "table", visible: [PROP], widths: {}, sorts: [], quickFilters: [] });

const STARTS: Array<FilterValue | undefined> = [
  undefined,
  { type: "exact", value: "a" },
  { type: "exact", value: 1 },
  { type: "exact", value: false },
  { type: "option", optionId: uid(30) as OptionId },
  { type: "relative", value: "today" },
  { type: "user", userId: uid(31) as UserId },
  { type: "me" },
];

const accepted = (rule: FilterRule): boolean =>
  ViewConfig.safeParse(serializeViewConfig({ ...BASE, filter: { type: "group", operator: "and", filters: [rule] } })).success;

describe("rule defaults and the view contract", () => {
  for (const [type, ops = []] of Object.entries(RULE_OPERATORS)) {
    const def = { id: PROP, type } as PropertyDefParsed;
    it(`${type}: every new or retargeted rule can be saved`, () => {
      expect(accepted(freshRule(def))).toBe(true);
      for (const op of ops) {
        for (const value of STARTS) {
          const start: FilterRule = { type: "property", propertyId: PROP, operator: freshRule(def).operator, ...(value === undefined ? {} : { value }) };
          const next = retarget(start, op);
          expect(accepted(next), `${op} from ${JSON.stringify(value)}`).toBe(true);
        }
      }
    });
  }

  it.each(["number", "select", "status", "date", "created_time", "last_edited_time", "created_by", "last_edited_by"] as const)("%s conditions start with no value", (type) => {
    const def = { id: PROP, type } as PropertyDefParsed;
    const fresh = freshRule(def);
    expect(fresh.value).toBeUndefined();
    for (const op of RULE_OPERATORS[type] ?? []) {
      if (op !== "date_is_within") expect(retarget(fresh, op).value, op).toBeUndefined();
    }
  });
});

describe("formula conditions", () => {
  const NUM = PropertyId.parse("00000000-0000-4000-8000-00000000000a");
  const CALC = PropertyId.parse("00000000-0000-4000-8000-00000000000b");
  const formula = (expression: string) =>
    parsePropertyDef({ v: 1, id: CALC, name: "Calc", type: "formula", config: { formulaVersion: 1, expression } });
  const num = parsePropertyDef({ v: 1, id: NUM, name: "Num", type: "number", config: { format: "number" } });

  it.each([
    [`prop("${NUM}") * 2`, "number_equals"],
    [`prop("${NUM}") > 2`, "checkbox_is"],
    [`"n " + prop("${NUM}")`, "string_is"],
    [`if(prop("${NUM}") > 0, "yes", "no")`, "string_is"],
    [`if(prop("${NUM}") > 0, empty, "no")`, "string_is"],
    [`if(prop("${NUM}") > 0, empty, 1)`, "number_equals"],
  ])("%s starts with %s", (expression, operator) => {
    const def = formula(expression);
    expect(freshRule(def, schemaOf([num, def])).operator).toBe(operator);
  });
});

describe("a new text condition", () => {
  it.each(["title", "text", "url", "email", "phone"] as const)("%s starts on contains", (type) => {
    expect(freshRule({ id: PROP, type } as PropertyDefParsed).operator).toBe("string_contains");
  });
});
