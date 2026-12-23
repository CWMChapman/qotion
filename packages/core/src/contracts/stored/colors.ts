import { z } from "zod";

export const OptionColor = z
  .enum(["default", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"])
  .meta({ id: "OptionColor", description: "Select/status option colour" });
export type OptionColor = z.infer<typeof OptionColor>;
