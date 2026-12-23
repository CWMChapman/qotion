import { describe, expect, it } from "vitest";
import { PropertyId, UserId } from "@tn/core/contracts";
import { computeOverwrote, mergeProps, type PropVersions } from "./lww.ts";

const PROP_A = PropertyId.parse("01950000-0000-7000-8000-000000000060");
const PROP_B = PropertyId.parse("01950000-0000-7000-8000-000000000061");
const ACTOR_1 = UserId.parse("01950000-0000-7000-8000-000000000001");
const ACTOR_2 = UserId.parse("01950000-0000-7000-8000-000000000002");

describe("rows/lww", () => {
  const pv: PropVersions = {
    [PROP_A]: { v: 4, by: ACTOR_2 },
    [PROP_B]: { v: 3, by: ACTOR_1 },
  };

  it.each<{
    name: string;
    keys: PropertyId[];
    ifMatch: number | undefined;
    actor: UserId;
    expected: PropertyId[];
  }>([
    { name: "no If-Match -> []", keys: [PROP_A, PROP_B], ifMatch: undefined, actor: ACTOR_1, expected: [] },
    { name: "other actor newer -> [k]", keys: [PROP_A], ifMatch: 2, actor: ACTOR_1, expected: [PROP_A] },
    { name: "own newer -> []", keys: [PROP_B], ifMatch: 1, actor: ACTOR_1, expected: [] },
    { name: "older (stored <= ifMatch) -> []", keys: [PROP_A], ifMatch: 4, actor: ACTOR_1, expected: [] },
    { name: "mixed -> only other actor's newer key", keys: [PROP_A, PROP_B], ifMatch: 2, actor: ACTOR_1, expected: [PROP_A] },
  ])("$name", ({ keys, ifMatch, actor, expected }) => {
    expect(computeOverwrote(pv, keys, { ifMatch, actor })).toEqual(expected);
  });

  it("mergeProps sets values and deletes keys patched to null", () => {
    const merged = mergeProps({ [PROP_A]: 1, [PROP_B]: true }, { [PROP_A]: null, [PROP_B]: false });
    expect(merged).toEqual({ [PROP_B]: false });
  });
});
