export { createOpSupport as createPageOpSupport, type OpSupport as PageOpSupport } from "./op-support.ts";
export { createPagesHooks, type PageRestoredHandler, type PagesAccessChangedHandler, type PagesHooks, type PagesHooksDeps } from "./hooks.ts";
export { createPurgeTrashHandler, type PurgeTrashDeps } from "./purge-job.ts";
export { pagesRoutes, type PagesRoutesOptions } from "./routes.ts";
export {
  createPageService,
  type CreatePageServiceInput,
  type MovePageServiceInput,
  type PageIdInput,
  type PageService,
  type PageServiceDeps,
  type PatchPageServiceInput,
} from "./service.ts";
