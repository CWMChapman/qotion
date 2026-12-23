import { type CollectionId, type FilterValue, type RelatedRef } from "@tn/core/contracts";
import { useEffect, useState, useSyncExternalStore } from "react";
import { relatedRef, relatedVersion, subscribeRelated } from "../../relatedRefs.ts";
import { fetchRowRefs } from "../../relationApi.ts";
import { Picker, type PickerOption } from "./Picker.tsx";

/** The value of a relation condition: one page of the linked database. */
export function RowRefPicker({ target, value, onChange }: { target: CollectionId; value: FilterValue | undefined; onChange: (next: FilterValue) => void }) {
  const [ids, setIds] = useState<readonly RelatedRef[]>([]);
  useSyncExternalStore(subscribeRelated, relatedVersion);
  useEffect(() => {
    // Offline or no access: only the chosen page is offered.
    void fetchRowRefs(target, "", 50).then(setIds, () => undefined);
  }, [target]);
  const picked = value?.type === "row" ? value.rowId : "";
  const options: PickerOption[] = ids.map((r) => ({ value: r.id, label: r.title || "Untitled" }));
  if (value?.type === "row" && !ids.some((r) => r.id === value.rowId)) {
    options.push({ value: value.rowId, label: relatedRef(value.rowId)?.title ?? "A page you can't access" });
  }
  const pick = (id: string) => {
    const found = ids.find((r) => r.id === id);
    if (found !== undefined) onChange({ type: "row", rowId: found.id });
  };
  return <Picker label="Page" value={picked} options={options} onPick={pick} />;
}
