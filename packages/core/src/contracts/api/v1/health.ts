import { z } from "zod";

export const Health = z
  .object({
    ok: z.literal(true),
  })
  .meta({
    id: "Health",
    description: "Liveness and readiness check response",
    examples: [{ ok: true }],
  });
export type Health = z.infer<typeof Health>;
