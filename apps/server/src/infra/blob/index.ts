import type { Env } from "../../env.ts";
import { createLocalBlobStore } from "./local.ts";
import type {
  BlobGetResult,
  BlobPutOptions,
  BlobSignedGetOptions,
  BlobSignedPutOptions,
  BlobStore,
} from "./port.ts";
import { createS3BlobStore } from "./s3.ts";

export type {
  BlobGetResult,
  BlobPutOptions,
  BlobSignedGetOptions,
  BlobSignedPutOptions,
  BlobStore,
};

function assertNever(value: never): never {
  throw new Error(`Unhandled storage kind: ${String(value)}`);
}

/** Creates the configured `BlobStore` adapter from `env.storage`. */
export function createBlobStore(env: Pick<Env, "storage">): BlobStore {
  switch (env.storage.kind) {
    case "local":
      return createLocalBlobStore(env.storage.root);
    case "s3":
      return createS3BlobStore(env.storage);
    default:
      return assertNever(env.storage);
  }
}
