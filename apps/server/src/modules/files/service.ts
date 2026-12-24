import type { CreateFileInput, CreateFileResponse, FileId, FileResponse } from "@tn/core/contracts";
import type { Op } from "../workspaces/index.ts";
import type { AnySessionOp } from "./any-session-op.ts";
import { completeFileOp } from "./complete-file.ts";
import { createFileOp } from "./create-file.ts";
import type { FilesServiceDeps } from "./deps.ts";
import { createFileFacts } from "./facts.ts";
import type { FileDownload } from "./meta.ts";
import { setPageRefs, type SetPageRefsInput } from "./page-refs.ts";
import { putContentOp, type PutContentInput } from "./put-content.ts";
import { createPutGate } from "./put-limits.ts";
import { getMetaOp, readBytesOp, readContentOp, readThumbOp } from "./read-file.ts";
import type { WriteTx } from "../../db/tx.ts";

export type { FilesServiceDeps } from "./deps.ts";
export type { PutContentInput } from "./put-content.ts";
export type { SetPageRefsInput } from "./page-refs.ts";

export type FilesService = {
  create: Op<CreateFileInput, CreateFileResponse>;
  complete: Op<{ fileId: FileId }, FileResponse>;
  getMeta: Op<{ fileId: FileId }, FileResponse>;
  /** The bytes of one file, for the workspace export. */
  readBytes: Op<{ fileId: FileId }, Buffer>;
  putContent: AnySessionOp<PutContentInput, void>;
  read: AnySessionOp<{ fileId: FileId }, FileDownload>;
  readThumb: AnySessionOp<{ fileId: FileId }, FileDownload>;
  /**
   * Server-internal (the derive job, inside its own transaction): the one member that is not an `op`, so
   * a service-wide `assertEveryMethodIsOp` must set it aside first.
   */
  setPageRefs(tx: WriteTx, input: SetPageRefsInput): Promise<void>;
};

/** Every member except `setPageRefs` is an `op` (`create`, `complete`, `getMeta`, `readBytes`) or an `opAnySession` (the rest). */
export function createFilesService(deps: FilesServiceDeps): FilesService {
  const facts = createFileFacts(deps);
  return {
    create: createFileOp(deps, facts),
    complete: completeFileOp(deps, facts),
    getMeta: getMetaOp(deps, facts),
    readBytes: readBytesOp(deps, facts),
    putContent: putContentOp(deps, createPutGate()),
    read: readContentOp(deps),
    readThumb: readThumbOp(deps),
    setPageRefs: (tx, input) => setPageRefs(tx, input, deps.now()),
  };
}
