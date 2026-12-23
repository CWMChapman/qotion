import { z } from "zod";
import { optional } from "./env-schema.ts";

export type StorageConfig =
  | { kind: "local"; root: string }
  | { kind: "s3"; bucket: string; region: string; endpoint: string | null; accessKeyId: string; secretAccessKey: string };

export const storageEnvFields = {
  STORAGE: optional(z.string().min(1)),
  FILES_MAX_BYTES: optional(z.coerce.number().int().min(1)),
  S3_BUCKET: optional(z.string().min(1)),
  S3_REGION: optional(z.string().min(1)),
  S3_ENDPOINT: optional(z.url({ protocol: /^https?$/ })),
  S3_ACCESS_KEY_ID: optional(z.string().min(1)),
  S3_SECRET_ACCESS_KEY: optional(z.string().min(1)),
};

type StorageSource = z.infer<z.ZodObject<typeof storageEnvFields>>;

const DEFAULT_STORAGE = "local:./data/files";
const S3_KEYS = ["S3_BUCKET", "S3_REGION", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const;

export function resolveStorage(s: StorageSource, errors: Set<string>): StorageConfig {
  const raw = s.STORAGE ?? DEFAULT_STORAGE;
  if (raw.startsWith("local:") && raw.length > "local:".length) return { kind: "local", root: raw.slice("local:".length) };
  if (raw !== "s3") errors.add("STORAGE");
  else for (const key of S3_KEYS) if (s[key] === undefined) errors.add(key);
  // After an error `loadEnv` throws, so the placeholders below never reach a caller.
  return {
    kind: "s3",
    bucket: s.S3_BUCKET ?? "",
    region: s.S3_REGION ?? "",
    endpoint: s.S3_ENDPOINT ?? null,
    accessKeyId: s.S3_ACCESS_KEY_ID ?? "",
    secretAccessKey: s.S3_SECRET_ACCESS_KEY ?? "",
  };
}
