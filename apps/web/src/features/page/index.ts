// Public API of the page feature: the route registry and the route-level view.
export { pageRoutes } from "./routes.ts";
export { PageView } from "./PageView.tsx";
export { PageMenu, type PageMenuProps } from "./components/PageMenu.tsx";
export { PageIconPicker, type PageIconPickerProps } from "./components/PageIconPicker.tsx";
export { onNewPageRequest, requestNewPage } from "./newPageRequest.ts";
