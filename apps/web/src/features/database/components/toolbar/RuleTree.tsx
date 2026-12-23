import { FILTER_LIMITS, type FilterGroupParsed, type FilterNodeParsed, measureFilter } from "@tn/core/contracts";
import { isOrphanFilter, liveViewConfig, schemaOf } from "@tn/core/domain";
import { useMemo } from "react";
import { IconClose } from "../../../../common/ui/index.ts";
import type { DbRef } from "../../store.ts";
import { useDefs, useViewConfig } from "./hooks.ts";
import { EMPTY_ROOT, RULE_OPERATORS, type TreeCtx, commitFilter, freshRule, mapGroup, requestRuleFocus } from "./ruleHelpers.ts";
import { Picker } from "./Picker.tsx";
import { RuleRow } from "./RuleRow.tsx";
import "./Rules.css";

const MATCH_OPTIONS = [
  { value: "and", label: "All of the following" },
  { value: "or", label: "Any of the following" },
];

export interface RuleTreeProps {
  dbRef: DbRef;
}

/** The view's saved filter as an editable tree: AND/OR per group, rules, nested groups within the caps. */
export function RuleTree({ dbRef }: RuleTreeProps) {
  const config = useViewConfig(dbRef.viewId);
  const defs = useDefs(dbRef.collectionId);
  const schema = useMemo(() => schemaOf(defs), [defs]);
  if (config === undefined) return null;
  const root = config.filter ?? EMPTY_ROOT;
  if (root.wrapsRoot === true) return <div className="rule">Unsupported filter</div>;
  const editable = defs.filter((d) => RULE_OPERATORS[d.type] !== undefined);
  const ctx: TreeCtx = { dbRef, schema, editable, canAddRule: editable.length > 0 && measureFilter(liveViewConfig(config, schema).filter ?? EMPTY_ROOT).rules < FILTER_LIMITS.maxRules };
  return (
    <div className="rules">
      <GroupNode node={root} path={[]} depth={1} ctx={ctx} />
    </div>
  );
}

interface GroupNodeProps {
  node: FilterGroupParsed;
  path: number[];
  /** Root = 1; a group at the maximum depth cannot take a nested group. */
  depth: number;
  ctx: TreeCtx;
}

function GroupNode({ node, path, depth, ctx }: GroupNodeProps) {
  const edit = (change: (g: FilterGroupParsed) => FilterGroupParsed) => commitFilter(ctx.dbRef, (root) => mapGroup(root, path, change));
  const [firstDef] = ctx.editable;
  // Rules on a deleted property stay saved (undo brings it back) but are not shown; `i` stays the saved index.
  const shown = node.filters.map((child, i) => ({ child, i })).filter(({ child }) => !isOrphanFilter(child, ctx.schema));
  const { filter } = useViewConfig(ctx.dbRef.viewId) ?? {};
  const addRule = () => {
    if (firstDef === undefined) return;
    // At the saved cap, the save drops the hidden rules, so the new one lands after the shown ones.
    const index = filter !== undefined && measureFilter(filter).rules >= FILTER_LIMITS.maxRules ? shown.length : node.filters.length;
    const saved = edit((g) => ({ ...g, filters: [...g.filters, freshRule(firstDef, ctx.schema)] }));
    if (saved) requestRuleFocus(ctx.dbRef.viewId, [...path, index]);
  };
  return (
    <div className={`rule-group depth-${depth}`}>
      {shown.length > 1 && (
        <Picker
          label="Match"
          value={node.operator}
          options={MATCH_OPTIONS}
          onPick={(x) => edit((g) => ({ ...g, operator: x === "or" ? "or" : "and" }))}
        />
      )}
      {shown.map(({ child, i }, at) => (
        <div key={i} className="rule-line">
          <span className="rule-conj">{at === 0 ? "Where" : node.operator === "and" ? "And" : "Or"}</span>
          <NodeView node={child} path={[...path, i]} depth={depth} ctx={ctx} onRemove={() => edit((g) => ({ ...g, filters: g.filters.filter((_, j) => j !== i) }))} />
        </div>
      ))}
      <div className="rule-actions">
        <button className="link-btn rule-add" disabled={!ctx.canAddRule || firstDef === undefined} onClick={addRule}>
          + Add rule
        </button>
        <button
          className="link-btn rule-add"
          disabled={depth >= FILTER_LIMITS.maxDepth}
          onClick={() => edit((g) => ({ ...g, filters: [...g.filters, { type: "group", operator: "and", filters: [] }] }))}
        >
          + Add group
        </button>
      </div>
    </div>
  );
}

interface NodeViewProps {
  node: FilterNodeParsed;
  path: number[];
  depth: number;
  ctx: TreeCtx;
  onRemove: () => void;
}

function NodeView({ node, path, depth, ctx, onRemove }: NodeViewProps) {
  return (
    <>
      {node.type === "group" && <GroupNode node={node} path={path} depth={depth + 1} ctx={ctx} />}
      {node.type === "property" && <RuleRow rule={node} path={path} ctx={ctx} />}
      {node.type === "unsupported" && <div className="rule">Unsupported filter</div>}
      <button className="icon-btn" aria-label={`Remove ${node.type === "group" ? "group" : "rule"}`} onClick={onRemove}>
        <IconClose size={12} />
      </button>
    </>
  );
}
