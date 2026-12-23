import type { NotificationItem, PropertyId } from "@tn/core/contracts";

/** What a `person_assigned` entry adds to the common fields; the property may have been deleted since. */
export function assignedFields(props: ReadonlyArray<{ id: PropertyId; name: string }> | undefined, propertyId: PropertyId) {
  const propertyName = (props?.find((p) => p.id === propertyId)?.name ?? "Person").slice(0, 200);
  const none = { blockId: null, threadId: null, commentId: null, excerpt: null, statusChange: null };
  return { ...none, type: "person_assigned", assignment: { propertyName } } satisfies Partial<NotificationItem>;
}
