export { rowsPlugin, type RowsPluginOptions } from "./routes.ts";
export {
  deriveRowSearchHandler,
  deriveRowSearchJob,
  rowSearchText,
  SEARCH_PROPS_MAX_BYTES,
} from "./search-text.ts";
export { rowAuthors } from "./repo.ts";
export { createRelationSyncHandler, enqueueCopiedRelations } from "./relation-sync.ts";
export {
  createRowService,
  type CreateRowInput,
  type ListRowsInput,
  type PatchRowInput,
  type RowRefsInput,
  type RowService,
  type RowServiceDeps,
} from "./service.ts";
