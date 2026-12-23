import { z } from "zod";
import { optional, type NodeEnv } from "./env-schema.ts";

export type PushConfig =
  | { kind: "memory" }
  | { kind: "none" }
  | { kind: "webpush"; publicKey: string; privateKey: string; subject: string };

export const pushEnvFields = {
  PUSH: optional(z.enum(["memory", "webpush", "none"])),
  VAPID_PUBLIC_KEY: optional(z.string().min(1)),
  VAPID_PRIVATE_KEY: optional(z.string().min(1)),
  VAPID_SUBJECT: optional(z.string().regex(/^(mailto:|https:\/\/)\S+$/)),
};

type PushSource = z.infer<z.ZodObject<typeof pushEnvFields>>;

const VAPID_ENV_KEYS = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"] as const;

export function resolvePush(s: PushSource, nodeEnv: NodeEnv, errors: Set<string>): PushConfig {
  const hasAllVapid = VAPID_ENV_KEYS.every((k) => s[k] !== undefined);
  const kind = s.PUSH ?? (nodeEnv === "test" ? "memory" : hasAllVapid ? "webpush" : "none");
  if (nodeEnv === "production" && kind === "memory") errors.add("PUSH");
  if (kind !== "webpush") return { kind };
  for (const k of VAPID_ENV_KEYS) if (s[k] === undefined) errors.add(k);
  return { kind: "webpush", publicKey: s.VAPID_PUBLIC_KEY ?? "", privateKey: s.VAPID_PRIVATE_KEY ?? "", subject: s.VAPID_SUBJECT ?? "" };
}
