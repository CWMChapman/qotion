// Public API of the page template gallery. Row templates of a database are a different thing: features/database.
export { TemplateGallery, type TemplateGalleryProps } from "./components/TemplateGallery.tsx";
export type { TemplateTeam } from "./components/TeamSelect.tsx";
export type { TemplatesContext } from "./api.ts";
export { placeNewPage } from "./placePage.ts";
export { closeTemplates, openTemplates, type ReplacedPage } from "./store.ts";
export { useTemplates } from "./useStore.ts";
