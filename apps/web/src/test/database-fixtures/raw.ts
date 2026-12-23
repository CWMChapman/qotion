// Local validation of the raw fixture shape and the name -> id lookups the adapter
// uses to re-key it. Guards throw with a "fixture:" message; nothing here touches the contract parsers.
import { PropertyType, StatusGroupId } from "@tn/core/contracts";
import { stableUuid } from "./ids.ts";

export type Raw = Record<string, unknown>;

export function rec(v: unknown, what: string): Raw {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error(`fixture: ${what} must be an object`);
  return Object.fromEntries(Object.entries(v));
}

export function list(v: unknown, what: string): unknown[] {
  if (!Array.isArray(v)) throw new Error(`fixture: ${what} must be an array`);
  return Array.from(v);
}

export function str(v: unknown, what: string): string {
  if (typeof v !== "string") throw new Error(`fixture: ${what} must be a string`);
  return v;
}

export function optStr(v: unknown, what: string): string | undefined {
  return v === undefined || v === null ? undefined : str(v, what);
}

export interface RawOption {
  name: string;
  color: string;
}

export interface RawGroup {
  id: StatusGroupId;
  name: string;
  options: RawOption[];
}

export interface RawProperty {
  name: string;
  type: PropertyType;
  options: RawOption[];
  groups: RawGroup[];
  defaultOption?: string;
  formula?: string;
}

function readOption(v: unknown, what: string): RawOption {
  const o = rec(v, what);
  return { name: str(o["name"], `${what}.name`), color: str(o["color"], `${what}.color`) };
}

export function readProperty(v: unknown, index: number): RawProperty {
  const what = `properties[${index}]`;
  const o = rec(v, what);
  const out: RawProperty = {
    name: str(o["name"], `${what}.name`),
    type: PropertyType.parse(o["type"]),
    options: o["options"] === undefined ? [] : list(o["options"], `${what}.options`).map((x) => readOption(x, what)),
    groups: o["groups"] === undefined ? [] : list(o["groups"], `${what}.groups`).map((g) => readGroup(g, what)),
  };
  const defaultOption = optStr(o["defaultOption"], `${what}.defaultOption`);
  if (defaultOption !== undefined) out.defaultOption = defaultOption;
  const formula = optStr(o["formula"], `${what}.formula`);
  if (formula !== undefined) out.formula = formula;
  return out;
}

function readGroup(v: unknown, what: string): RawGroup {
  const o = rec(v, `${what}.group`);
  return {
    id: StatusGroupId.parse(o["id"]),
    name: str(o["name"], `${what}.group.name`),
    options: list(o["options"], `${what}.group.options`).map((x) => readOption(x, what)),
  };
}

// ---- name -> id lookups ----------------------------------------------------------------------------------------

export interface Lookup {
  propId(name: string): string;
  optId(propName: string, optName: string): string;
  typeOf(propName: string): PropertyType | undefined;
}

export function buildLookup(props: RawProperty[]): Lookup {
  const types = new Map(props.map((p) => [p.name, p.type]));
  const optionNames = new Map(
    props.map((p) => [p.name, new Set([...p.options, ...p.groups.flatMap((g) => g.options)].map((o) => o.name))]),
  );
  return {
    propId: (name) => {
      if (!types.has(name)) throw new Error(`fixture: unknown property "${name}"`);
      return stableUuid(`prop:${name}`);
    },
    optId: (propName, optName) => {
      if (!optionNames.get(propName)?.has(optName)) throw new Error(`fixture: unknown option "${propName}" / "${optName}"`);
      return stableUuid(`opt:${propName}:${optName}`);
    },
    typeOf: (name) => types.get(name),
  };
}

