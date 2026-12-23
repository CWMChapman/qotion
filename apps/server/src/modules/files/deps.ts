import type { Db } from "../../db/client.ts";
import type { Env } from "../../env.ts";
import type { BlobStore } from "../../infra/blob/port.ts";
import type { Jobs } from "../../infra/jobs/port.ts";
import type { WorkspaceAccess } from "../workspaces/index.ts";
import type { FilesPagesPort } from "./ports.ts";

export type FilesServiceDeps = {
  db: Pick<Db, "pool" | "orm">;
  blob: BlobStore;
  jobs: Jobs;
  pages: FilesPagesPort;
  access: WorkspaceAccess;
  env: Pick<Env, "filesMaxBytes" | "betterAuthSecret">;
  now: () => Date;
  newId: () => string;
};

export const OCTET_STREAM = "application/octet-stream";
