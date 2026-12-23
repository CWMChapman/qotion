import type { CollectionId, PropertyId, PropertyType } from "@tn/core/contracts";
import type { Schema } from "@tn/core/domain";
import { databaseActions } from "../../store.ts";
import { PropertyPick } from "./PropertyPick.tsx";

type NewPropertyType = Exclude<PropertyType, "unknown">;

export interface ViewSetupProps {
  message: string;
  collectionId: CollectionId;
  schema: Schema;
  /** The property types this layout can use; the first is the one "Add" creates. */
  types: readonly [NewPropertyType, ...NewPropertyType[]];
  add: { label: string; name: string };
  onPick: (id: PropertyId) => void;
}

/** Empty state of a view whose date or group property is unset or deleted: pick one, or add one. */
export function ViewSetup({ message, collectionId, schema, types, add, onPick }: ViewSetupProps) {
  const options = [...schema.values()].filter((p) => types.some((t) => t === p.type));
  const create = () => {
    const taken = new Set([...schema.values()].map((p) => p.name));
    let name = add.name;
    for (let i = 1; taken.has(name); i += 1) name = `${add.name} ${i}`;
    // A failed create is already a store notice.
    databaseActions.createProperty(collectionId, { name, type: types[0] }).then(onPick, () => undefined);
  };
  return (
    <div className="page-pad-left">
      <div className="empty-view">
        <div>{message}</div>
        {options.length > 0 ? (
          <PropertyPick label="Choose property" options={options} onPick={onPick} />
        ) : (
          <button type="button" className="btn-ghost" onClick={create}>
            + {add.label}
          </button>
        )}
      </div>
    </div>
  );
}
