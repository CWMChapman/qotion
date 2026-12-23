import {
  type FilterOperator,
  type FilterRule,
  type FilterValue,
  OptionId,
  type PropertyDefParsed,
  RelativeDay,
  RelativeRange,
} from "@tn/core/contracts";
import { describeFilter, groupedOptions } from "@tn/core/domain";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  CHECK_OPTIONS,
  DATE_OPS,
  DAY_OPTIONS,
  EMPTY_OPS,
  operatorLabel,
  PERSON_OPS,
  RANGE_OPTIONS,
  type TreeCtx,
  commitFilter,
  freshRule,
  mapRule,
  operatorsFor,
  retarget,
  takeRuleFocus,
  withValue,
} from "./ruleHelpers.ts";
import { PersonPicker } from "./PersonPicker.tsx";
import { RowRefPicker } from "./RowRefPicker.tsx";
import { Picker, type PickerOption } from "./Picker.tsx";
import { propertyOptions } from "./propertyOptions.tsx";
import { Pill } from "../values/Pill.tsx";
import { StatusPill } from "../values/StatusPill.tsx";

export interface RuleRowProps {
  rule: FilterRule;
  path: number[];
  ctx: TreeCtx;
}

/** Editable property/condition/value row for a single filter rule. */
export function RuleRow({ rule, path, ctx }: RuleRowProps) {
  const row = useRef<HTMLDivElement>(null);
  const { viewId } = ctx.dbRef;
  useEffect(() => {
    // The third control is the value input or picker.
    if (takeRuleFocus(viewId, path)) row.current?.querySelector<HTMLElement>(":scope > :nth-child(3)")?.focus();
  }, [viewId, path]);
  const def = ctx.schema.get(rule.propertyId);
  const ops = def === undefined ? undefined : operatorsFor(def, ctx.schema);
  if (def === undefined || ops === undefined) return <div className="rule">{describeFilter(rule, ctx.schema)}</div>;
  const change = (next: (r: FilterRule) => FilterRule) => commitFilter(ctx.dbRef, (root) => mapRule(root, path, next));
  return (
    <div ref={row} className="rule rule-edit">
      <Picker
        label="Property"
        value={rule.propertyId}
        options={propertyOptions(ctx.editable)}
        onPick={(id) => {
          const next = ctx.editable.find((d) => d.id === id);
          if (next !== undefined) change(() => freshRule(next, ctx.schema));
        }}
      />
      <Picker
        label="Condition"
        value={rule.operator}
        options={ops.map((op) => ({ value: op, label: operatorLabel(def, op) }))}
        onPick={(x) => {
          const op = ops.find((o) => o === x);
          if (op !== undefined) change((r) => retarget(r, op));
        }}
      />
      <ValueControl rule={rule} def={def} onChange={(value) => change((r) => withValue(r, value))} />
    </div>
  );
}

type Emit = (value: FilterValue | undefined) => void;

/** Parse a picked string with `schema` and hand the typed value on; anything unrecognised is ignored. */
function accept<T>(schema: { safeParse(x: unknown): { success: true; data: T } | { success: false } }, x: string, handle: (value: T) => void): void {
  const parsed = schema.safeParse(x);
  if (parsed.success) handle(parsed.data);
}

/** The value editor for a rule: a choice picker, a number or text input, or nothing when the condition takes no value. */
function ValueControl({ rule, def, onChange }: { rule: FilterRule; def: PropertyDefParsed; onChange: Emit }) {
  const { operator: op, value: v } = rule;
  const choice = choiceFor(rule, def, onChange);
  if (choice !== undefined) return choice;
  if (EMPTY_OPS.includes(op)) return null;
  if (op.startsWith("number_")) return <NumberInput value={v?.type === "exact" && typeof v.value === "number" ? v.value : undefined} onChange={onChange} />;
  return <input type="text" aria-label="Value" placeholder="Value" maxLength={1000} value={v?.type === "exact" ? String(v.value) : ""} onChange={(e) => onChange({ type: "exact", value: e.target.value })} />;
}

/** The choice pickers (relative day or range, person, option, status group, checkbox); undefined for other conditions. */
function choiceFor(rule: FilterRule, def: PropertyDefParsed, onChange: Emit): ReactNode | undefined {
  const { operator: op, value: v } = rule;
  if (DATE_OPS.includes(op)) return datePick(op, v, onChange);
  if (PERSON_OPS.includes(op)) return <PersonPicker value={v} onChange={onChange} />;
  if (def.type === "relation" && op.startsWith("relation_")) return <RowRefPicker target={def.config.targetCollectionId} value={v} onChange={onChange} />;
  if (op === "status_is_group") return groupPick(def, v, onChange);
  if (op.startsWith("enum_") || op.startsWith("status_")) return optionPick(def, v, onChange);
  if (op.startsWith("checkbox_")) {
    const picked = v?.type === "exact" && v.value === false ? "false" : "true";
    return <Picker label="Checked" value={picked} options={choices(CHECK_OPTIONS)} onPick={(x) => onChange({ type: "exact", value: x === "true" })} />;
  }
  return undefined;
}

function datePick(op: FilterOperator, v: FilterValue | undefined, onChange: Emit): ReactNode {
  if (op === "date_is_within") {
    const onPick = (x: string) => accept(RelativeRange, x, (value) => onChange({ type: "range", value }));
    return <Picker label="Relative range" value={v?.type === "range" ? v.value : "this_week"} options={choices(RANGE_OPTIONS)} onPick={onPick} />;
  }
  const onPick = (x: string) => accept(RelativeDay, x, (value) => onChange({ type: "relative", value }));
  return <Picker label="Relative day" value={v?.type === "relative" ? v.value : ""} options={choices(DAY_OPTIONS)} onPick={onPick} />;
}

function optionPick(def: PropertyDefParsed, v: FilterValue | undefined, onChange: Emit): ReactNode {
  const options = groupedOptions(def).flatMap((g) =>
    g.options.map((o) => ({
      value: o.id,
      label: o.name,
      node: def.type === "status" ? <StatusPill option={o} /> : <Pill option={o} />,
      ...(g.name === null ? {} : { group: g.name }),
    })),
  );
  const onPick = (x: string) => accept(OptionId, x, (optionId) => onChange({ type: "option", optionId }));
  return <Picker label="Option" value={v?.type === "option" ? v.optionId : ""} options={options} onPick={onPick} />;
}

/** A number field that shows exactly what was typed; it saves once the text is a number, and no value when emptied. */
function NumberInput({ value, onChange }: { value: number | undefined; onChange: Emit }) {
  const [state, setState] = useState({ value, draft: String(value ?? "") });
  if (state.value !== value) {
    // Our own save keeps the typed text ("1.50"); a change from elsewhere replaces it.
    const same = state.draft.trim() !== "" && Number(state.draft) === value;
    setState({ value, draft: same ? state.draft : String(value ?? "") });
  }
  const onInput = (draft: string) => {
    setState((s) => ({ ...s, draft }));
    const text = draft.trim();
    if (text === "") onChange(undefined);
    else if (Number.isFinite(Number(text))) onChange({ type: "exact", value: Number(text) });
  };
  return <input type="text" inputMode="decimal" aria-label="Value" placeholder="Value" value={state.draft} onChange={(e) => onInput(e.target.value)} />;
}

function groupPick(def: PropertyDefParsed, v: FilterValue | undefined, onChange: Emit): ReactNode {
  const groups = def.type === "status" ? def.config.groups : [];
  const pairs = groups.map((g): [string, string] => [g.id, g.name]);
  const onPick = (x: string) => {
    const group = groups.find((g) => g.id === x);
    if (group !== undefined) onChange({ type: "status_group", groupId: group.id });
  };
  return <Picker label="Status group" value={v?.type === "status_group" ? v.groupId : ""} options={choices(pairs)} onPick={onPick} />;
}

function choices(pairs: ReadonlyArray<readonly [string, string]>): PickerOption[] {
  return pairs.map(([value, label]) => ({ value, label }));
}
