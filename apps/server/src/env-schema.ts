import { z } from "zod";

export type NodeEnv = "development" | "test" | "production";

// Why: an empty `FOO=` line in a .env file means "unset", not "the empty string".
export const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === "" ? undefined : v), schema.optional());
