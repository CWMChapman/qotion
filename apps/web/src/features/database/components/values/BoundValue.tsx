import { useMemo } from "react";
import { type OptionId, type PropertyDef, type PropertyDefParsed, type PropertyId, type PropertyValue, type Row, type RowId, OptionId as OptionIdSchema, PropertyValue as PropertyValueSchema, isComputedPropertyType } from "@tn/core/contracts";
import { type Schema, getValue, richTextFromPlain } from "@tn/core/domain";
import { type DbRef, databaseActions, databaseSelectors } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import { EditableValue } from "./EditableValue.tsx";
import { Checkbox } from "./Checkbox.tsx";
import { automaticHint } from "./automatic.ts";
import { ValueView, type ValueVariant } from "./ValueView.tsx";
import { nextOptionColor, withOption } from "./option-config.ts";
import { randomUuid } from "../../../../common/id/randomUuid.ts";
import { queryContext } from "../../queryContext.ts";
import { editValue } from "./editValue.ts";

export interface BoundValueProps {
  dbRef: DbRef;
  rowId: RowId;
  propertyId: PropertyId;
  variant: ValueVariant;
  placeholder?: string;
}

/**
 * One property value of one row, read from and written to the database store. Edits go through `patchRow`;
 * a select/status "Create option" first appends the option to the property, then the row takes it.
 */
export function BoundValue({ dbRef, rowId, propertyId, variant, placeholder }: BoundValueProps) {
  const def = useDatabase((s) => databaseSelectors.properties(s, dbRef.collectionId).find((d) => d.id === propertyId));
  const row = useDatabase((s) => s.rows[rowId]);
  // Not read before the properties load: the selector would build a new empty schema on every call.
  const schema = useDatabase((s) => (s.properties[dbRef.collectionId] === undefined ? undefined : databaseSelectors.schema(s, dbRef.collectionId)));
  // Computed values (formula, created/edited) are never stored in `props`: compute from the row itself, so a row the view filters out has its value too.
  const computed = useMemo(() => computedValue(row, schema, propertyId), [row, schema, propertyId]);
  if (def === undefined || row === undefined) return null;
  const stored = row.props[propertyId] ?? (def.type === "title" ? richTextFromPlain(row.title) : undefined);
  const value = isComputedPropertyType(def.type) ? computed : stored;
  if (variant === "card") return <CardValue def={def} value={value} />;
  // A stored value is a PropertyValue (or the title's rich text); an absent one is an empty value.
  const before = PropertyValueSchema.safeParse(stored ?? null);
  const onChange = (next: PropertyValue) => editValue(rowId, propertyId, { before: before.success ? before.data : null, next });
  return (
    <EditableValue
      def={def}
      value={value}
      zone={queryContext().zone}
      variant={variant}
      placeholder={placeholder}
      hint={rollupHint(def, schema)}
      onChange={onChange}
      onUpload={def.type === "files" ? (file) => databaseActions.uploadRowFile(rowId, file) : undefined}
      onCreateOption={def.type === "select" || def.type === "multi_select" || def.type === "status" ? (name) => createOption(def, name) : undefined}
    />
  );
}

/** A computed value of one row (formula, created/edited, rollup); undefined for a stored property. */
function computedValue(row: Row | undefined, schema: Schema | undefined, propertyId: PropertyId): unknown {
  if (row === undefined || schema === undefined || !isComputedPropertyType(schema.get(propertyId)?.type)) return undefined;
  const titleId = [...schema.values()].find((d) => d.type === "title")?.id;
  const rowPropsWithTitle =
    titleId === undefined || row.props[titleId] !== undefined ? row.props : { ...row.props, [titleId]: richTextFromPlain(row.title) };
  const queryRow = {
    id: row.id,
    createdTime: row.createdAt,
    createdBy: row.createdBy,
    // Rows cached offline from an older server have no lastEdited fields.
    lastEditedTime: row.lastEditedAt ?? row.updatedAt,
    lastEditedBy: row.lastEditedBy ?? row.updatedBy,
    props: rowPropsWithTitle,
    computed: row.rollups,
  };
  return getValue(queryRow, propertyId, schema);
}

function rollupHint(def: PropertyDefParsed | PropertyDef, schema: Schema | undefined): string | undefined {
  return def.type === "rollup" ? `Calculated from ${schema?.get(def.config.relationPropertyId)?.name ?? "a relation"}` : undefined;
}

/** Board and calendar cards only display: no editor and no link, so a click anywhere opens the row. */
function CardValue({ def, value }: { def: PropertyDefParsed; value: unknown }) {
  return (
    <div className={`editable v-card type-${def.type} readonly`} title={automaticHint(def.type)}>
      {def.type === "checkbox" ? (
        <label className="card-check">
          <Checkbox checked={value === true} label={def.name} />
          {def.name}
        </label>
      ) : def.type === "url" && typeof value === "string" ? (
        <span className="url-text">{value.replace(/^(https?:\/\/|mailto:)/i, "")}</span>
      ) : (
        <ValueView def={def} value={value} zone={queryContext().zone} variant="card" />
      )}
    </div>
  );
}

/** Mints the option, saves it on the property, and resolves once the property write is confirmed. */
async function createOption(def: PropertyDef, name: string): Promise<OptionId> {
  const id = OptionIdSchema.parse(randomUuid());
  const count = def.type === "select" || def.type === "multi_select" || def.type === "status" ? def.config.options.length : 0;
  const config = withOption(def, { id, name, color: nextOptionColor(count) });
  if (config === null) throw new Error("option creation needs a select, multi-select or status property");
  await databaseActions.updateProperty(def.id, { name: def.name, type: def.type, config });
  return id;
}
