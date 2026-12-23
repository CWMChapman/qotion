export { getPropertySchemas, type PropertySchemaRead } from "./named-queries.ts";
export { createShownProperty, showInTableViews, type ShowInViewsDeps } from "./show.ts";
export { propertiesPlugin, type PropertiesPluginOptions } from "./routes.ts";
export {
  createPropertyService,
  type CreatePropertyInput,
  type PropertyService,
  type PropertyServiceDeps,
  type RemovePropertyInput,
  type UpdatePropertyInput,
} from "./service.ts";
export { createRelationPairHandler, type ReverseCreated } from "./relation-pair.ts";
