import type { PropertyDefParsed } from "@tn/core/contracts";
import { schemaOf } from "@tn/core/domain";
import type { DbRef } from "../../store.ts";
import { useDefs, useViewConfig } from "./hooks.ts";
import { PropertySearch } from "./PropertySearch.tsx";
import { RULE_OPERATORS, commitFilter, freshRule, requestRuleFocus } from "./ruleHelpers.ts";
import "./Rules.css";

/** "Filter by…": the first step of a filter. Picking a property saves a rule on it, then the rule editor shows. */
export function FilterByList({ dbRef }: { dbRef: DbRef }) {
  const all = useDefs(dbRef.collectionId);
  const defs = all.filter((d) => RULE_OPERATORS[d.type] !== undefined);
  const count = useViewConfig(dbRef.viewId)?.filter?.filters.length ?? 0;
  const add = (def: PropertyDefParsed) => {
    const saved = commitFilter(dbRef, (root) => ({ ...root, filters: [...root.filters, freshRule(def, schemaOf(all))] }));
    if (saved) requestRuleFocus(dbRef.viewId, [count]);
  };
  return <PropertySearch label="Filter by…" defs={defs} onPick={add} icons enterKeyHint="search" />;
}
