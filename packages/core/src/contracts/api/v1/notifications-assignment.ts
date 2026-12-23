import { z } from "zod";

export const NotificationAssignment = z
  .object({ propertyName: z.string().max(200) })
  .meta({ id: "NotificationAssignment", description: "Set for `person_assigned`: the person property the recipient was added to", examples: [{ propertyName: "Assignee" }] });
export type NotificationAssignment = z.infer<typeof NotificationAssignment>;
