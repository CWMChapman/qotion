import { useLayoutEffect, useRef } from "react";
import { type FilterNodeParsed, isUnsupported, measureFilter } from "@tn/core/contracts";
import { type Schema, isStaleOptionRule, schemaOf } from "@tn/core/domain";
import { IconChevronDown, IconFilter, Popover, useAnchor } from "../../../../common/ui/index.ts";
import type { DbRef } from "../../store.ts";
import { useDefs, useLiveViewConfig } from "./hooks.ts";
import { takeFilterOpenRequest } from "./filterOpenRequest.ts";
import { FilterByList } from "./FilterByList.tsx";
import { RuleTree } from "./RuleTree.tsx";
import "./Rules.css";

export interface RulesChipProps {
  dbRef: DbRef;
}

/** Rules naming a deleted option; they filter nothing, so the chip leaves them out. */
function countStale(node: FilterNodeParsed, schema: Schema): number {
  if (isUnsupported(node)) return 0;
  if (node.type === "property") return isStaleOptionRule(node, schema.get(node.propertyId)) ? 1 : 0;
  return node.filters.reduce((sum, c) => sum + countStale(c, schema), 0);
}

/** Filter-bar chip for the view's saved filter: shows the rule count and opens the editable rule tree. */
export function RulesChip({ dbRef }: RulesChipProps) {
  const a = useAnchor();
  const config = useLiveViewConfig(dbRef);
  const defs = useDefs(dbRef.collectionId);
  const chip = useRef<HTMLButtonElement>(null);
  const { openAt } = a;
  useLayoutEffect(() => {
    // The Filter icon asked for this view's list: open it before paint; the next click on the chip closes it.
    if (takeFilterOpenRequest(dbRef.viewId) && chip.current !== null) openAt(chip.current);
  }, [dbRef.viewId, openAt]);
  // Why read-only label: a root this version cannot read is held as a wrapper; there is nothing to count.
  if (config?.filter?.wrapsRoot === true) {
    return (
      <span className="chip" role="status">
        <IconFilter size={13} /> Unsupported filter
      </span>
    );
  }
  const n = config?.filter === undefined ? 0 : measureFilter(config.filter).rules - countStale(config.filter, schemaOf(defs));
  return (
    <>
      <button
        ref={chip}
        className={`chip ${n > 0 ? "active" : ""}`}
        onClick={a.toggle}
      >
        <IconFilter size={13} /> {n === 0 ? "Filter" : `${n} ${n === 1 ? "rule" : "rules"}`} <IconChevronDown size={10} />
      </button>
      {a.isOpen && (
        <Popover anchor={a.anchor} onClose={a.close} width={420}>
          {config !== undefined && config.filter === undefined ? (
            <FilterByList dbRef={dbRef} />
          ) : (
            <div className="rules-pop">
              <RuleTree dbRef={dbRef} />
            </div>
          )}
        </Popover>
      )}
    </>
  );
}
