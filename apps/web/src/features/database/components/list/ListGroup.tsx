import { type ReactNode, useState } from "react";
import type { PropertyDefParsed } from "@tn/core/contracts";
import type { Group } from "@tn/core/domain";
import { IconChevronDown, IconChevronRight } from "../../../../common/ui/index.ts";
import { Pill } from "../values/Pill.tsx";
import { StatusPill } from "../values/StatusPill.tsx";

export interface ListGroupProps {
  group: Group;
  prop: PropertyDefParsed | undefined;
  children: ReactNode;
}

/** A collapsible list group: its option pill and row count, then its rows and "New page". */
export function ListGroup({ group, prop, children }: ListGroupProps) {
  const [open, setOpen] = useState(true);
  const heading = group.option ? (
    prop?.type === "status" ? <StatusPill option={group.option} /> : <Pill option={group.option} />
  ) : (
    <span className={group.label === undefined ? "list-group-none" : undefined}>{group.label ?? `No ${prop?.name ?? "group"}`}</span>
  );

  return (
    <div className="list-group" data-list-group={group.key}>
      <button type="button" className="list-group-head" data-list-head aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="list-group-toggle">{open ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}</span>
        {heading}
        <span className="list-group-count">{group.rows.length}</span>
      </button>
      {open && children}
    </div>
  );
}
