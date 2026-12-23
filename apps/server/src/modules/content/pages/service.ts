import { createOpSupport, type PageServiceDeps } from "./op-support.ts";
import { duplicateOp } from "./ops-duplicate.ts";
import { listChildrenOp } from "./ops-list.ts";
import { getOp, getTreeOp, listTrashOp } from "./ops-read.ts";
import { deleteForeverOp, restoreOp, trashOp } from "./ops-trash.ts";
import { createOp, moveOp, patchOp } from "./ops-write.ts";

export type { PageServiceDeps } from "./op-support.ts";
export type { CreatePageServiceInput, MovePageServiceInput, PageIdInput, PatchPageServiceInput } from "./ops-write.ts";

/**
 * The pages service: every member is an `op` (`assertEveryMethodIsOp`). `trash` and `restore` also accept
 * a system ctx (`SYSTEM_ALLOWED`); every other method refuses it.
 */
export function createPageService(deps: PageServiceDeps) {
  const sup = createOpSupport(deps);
  return {
    getTree: getTreeOp(sup),
    get: getOp(sup),
    listChildren: listChildrenOp(sup),
    create: createOp(sup),
    patch: patchOp(sup),
    move: moveOp(sup),
    trash: trashOp(sup),
    restore: restoreOp(sup),
    deleteForever: deleteForeverOp(sup),
    listTrash: listTrashOp(sup),
    duplicate: duplicateOp(sup),
  };
}

export type PageService = ReturnType<typeof createPageService>;
