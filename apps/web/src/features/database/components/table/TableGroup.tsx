import { type ReactNode, useState } from "react";
import type { PropertyDefParsed, RowProps } from "@tn/core/contracts";
import { type Group, type QueryRow } from "@tn/core/domain";
import { IconChevronDown, IconChevronRight } from "../../../../common/ui/index.ts";
import { Pill } from "../values/Pill.tsx";
import { StatusPill } from "../values/StatusPill.tsx";
import { groupExtra } from "../view-body/helpers.ts";

export interface TableGroupProps {
  group: Group;
  prop: PropertyDefParsed | undefined;
  header: ReactNode;
  renderBody: (rows: QueryRow[], extra: RowProps, key: string) => ReactNode;
}

/** A collapsible table group. Its "New page" row starts with the group's value. */
export function TableGroup({ group, prop, header, renderBody }: TableGroupProps) {
  const [open, setOpen] = useState(true);
  const extra = groupExtra(group, prop?.id);
  const heading = group.option ? (
    prop?.type === "status" ? <StatusPill option={group.option} /> : <Pill option={group.option} />
  ) : (
    <span className={group.label === undefined ? "t-group-none" : undefined}>{group.label ?? `No ${prop?.name ?? "group"}`}</span>
  );

  return (
    <div className="t-group" data-list-group={group.key}>
      <button type="button" className="t-group-head" data-list-head="" onClick={() => setOpen(!open)}>
        <span className="t-group-toggle">{open ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}</span>
        {heading}
        <span className="t-group-count">{group.rows.length}</span>
      </button>
      {open && (
        <>
          {header}
          {renderBody(group.rows, extra, group.key)}
        </>
      )}
    </div>
  );
}
