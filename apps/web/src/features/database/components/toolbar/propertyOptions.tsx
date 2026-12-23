import type { PropertyDefParsed } from "@tn/core/contracts";
import { PropIcon } from "../../../../common/ui/index.ts";
import type { PickerOption } from "./Picker.tsx";

/** Properties as picker choices, each with its type icon. */
export function propertyOptions(defs: readonly PropertyDefParsed[]): PickerOption[] {
  return defs.map((d) => ({
    value: d.id,
    label: d.name,
    node: (
      <>
        <PropIcon type={d.type} size={14} /> {d.name}
      </>
    ),
  }));
}
