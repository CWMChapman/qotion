import { PageActivity, PageActivityQuery, WorkspacePageParams } from "@tn/core/contracts";
import { routeSchema } from "../../../../http/route-doc.ts";

const AT = "2026-12-09T11:00:00.000Z";
const USER_ID = "01950000-0000-7000-8000-000000000001";

/** The documentation (operationId, schemas, example) of the page activity route; `routes.ts` binds the handler. */
export const pageActivityRouteSchemas = {
  listPageActivity: routeSchema({
    operationId: "listPageActivity",
    summary: "List a page's activity",
    description:
      "Lists the activity of a page and of its rows, newest first, with the actor of each entry. " +
      "Agent entries name the connected client. Pass `nextBefore` as `before` for the next page. " +
      "A page the caller cannot see is 404.",
    tags: ["pages"],
    auth: "session",
    params: WorkspacePageParams,
    // `extend` drops the contract's component id, so fastify-swagger inlines the query (a `$ref` there does not resolve).
    querystring: PageActivityQuery.extend({}),
    response: {
      status: 200,
      schema: PageActivity,
      description: "One page of the activity, newest first",
      example: {
        items: [
          { seq: 42, at: AT, verb: "page.updated", actor: { kind: "agent", userId: USER_ID, name: "Ada", clientName: "Claude" } },
          { seq: 41, at: AT, verb: "row.create", actor: { kind: "system", userId: null, name: null, clientName: null } },
        ],
        nextBefore: 41,
      },
    },
    errors: ["NOT_FOUND"],
  }),
};
