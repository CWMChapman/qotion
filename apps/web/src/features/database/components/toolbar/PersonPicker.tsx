import { type FilterValue, UserId } from "@tn/core/contracts";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useAccountStore } from "../../../account/index.ts";
import { loadMembers, memberNames, memberScope, membersVersion, subscribeMembers } from "../../../people/index.ts";
import { Picker, type PickerOption } from "./Picker.tsx";

const ME = "me";

/** The value of a person condition: "Me" (whoever is looking) or one workspace member. */
export function PersonPicker({ value, onChange }: { value: FilterValue | undefined; onChange: (next: FilterValue) => void }) {
  const current = useAccountStore((s) => s.current);
  const workspace = useAccountStore((s) => s.workspace);
  const scope = useMemo(() => memberScope({ current, workspace }), [current, workspace]);
  // Re-render when the member list arrives; the options below are rebuilt on every render.
  useSyncExternalStore(subscribeMembers, membersVersion);
  useEffect(() => {
    // On failure only "Me" is offered; the next opening retries.
    if (scope !== null) void loadMembers(scope).catch(() => undefined);
  }, [scope]);
  const picked = value?.type === "user" ? value.userId : value?.type === "me" ? ME : "";
  const names = scope === null ? new Map<string, string>() : memberNames(scope);
  const options: PickerOption[] = [{ value: ME, label: "Me" }, ...[...names].map(([id, name]) => ({ value: id, label: name }))];
  // A saved person who has left the workspace still shows as chosen.
  if (picked !== "" && picked !== ME && !names.has(picked)) options.push({ value: picked, label: "Unknown user" });
  const pick = (x: string) => {
    if (x === ME) return onChange({ type: "me" });
    const userId = UserId.safeParse(x);
    if (userId.success) onChange({ type: "user", userId: userId.data });
  };
  return <Picker label="Person" value={picked} options={options} onPick={pick} />;
}
