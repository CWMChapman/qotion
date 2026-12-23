import { OptionId, type PropertyDefParsed, PropertyId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { groupedOptions } from "./options.ts";

const oid = (n: number) => OptionId.parse(`00000000-0000-4000-8000-00000000000${n}`);
const pid = PropertyId.parse("00000000-0000-4000-8000-0000000000a1");
const [A, B, C, D] = [oid(1), oid(2), oid(3), oid(4)];
const opt = (id: typeof A, name: string) => ({ id, name, color: "gray" as const });

const status = (groups: [typeof A[], typeof A[], typeof A[]], extra: ReturnType<typeof opt>[] = []): PropertyDefParsed => ({
  v: 1,
  id: pid,
  name: "Stage",
  type: "status",
  config: {
    options: [opt(C, "Done"), opt(A, "Todo"), opt(B, "Doing"), ...extra],
    groups: [
      { id: "to_do", name: "To-do", optionIds: groups[0] },
      { id: "in_progress", name: "In progress", optionIds: groups[1] },
      { id: "complete", name: "Complete", optionIds: groups[2] },
    ],
  },
});

describe("groupedOptions", () => {
  it("returns the three headed groups in group order", () => {
    const out = groupedOptions(status([[A], [B], [C]]));
    expect(out.map((g) => [g.id, g.name, g.options.map((o) => o.name)])).toEqual([
      ["to_do", "To-do", ["Todo"]],
      ["in_progress", "In progress", ["Doing"]],
      ["complete", "Complete", ["Done"]],
    ]);
  });

  it("omits empty groups unless keepEmpty", () => {
    const def = status([[A], [], [C, B]]);
    expect(groupedOptions(def).map((g) => g.id)).toEqual(["to_do", "complete"]);
    expect(groupedOptions(def, { keepEmpty: true }).map((g) => g.id)).toEqual(["to_do", "in_progress", "complete"]);
  });

  it("appends options in no group last, without a heading", () => {
    const out = groupedOptions(status([[A], [B], [C]], [opt(D, "Stray")]));
    expect(out.at(-1)).toMatchObject({ id: null, name: null });
    expect(out.at(-1)?.options.map((o) => o.name)).toEqual(["Stray"]);
  });

  it("gives select one unheaded group and other types none", () => {
    const select: PropertyDefParsed = { v: 1, id: pid, name: "Tag", type: "select", config: { options: [opt(A, "One")] } };
    expect(groupedOptions(select)).toEqual([{ id: null, name: null, options: [opt(A, "One")] }]);
    expect(groupedOptions({ v: 1, id: pid, name: "T", type: "text", config: {} })).toEqual([]);
    expect(groupedOptions(undefined)).toEqual([]);
  });
});
