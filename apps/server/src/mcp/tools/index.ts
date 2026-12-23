import type { z } from "zod";
import type { ToolDef } from "../tool.ts";
import { archivePagesTool } from "./archive-pages.ts";
import { createCommentTool } from "./create-comment.ts";
import { createDatabase } from "./create-database.ts";
import { createPagesTool } from "./create-pages.ts";
import { createView } from "./create-view.ts";
import { fetch } from "./fetch.ts";
import { getCommentsTool } from "./get-comments.ts";
import { getTeamsTool } from "./get-teams.ts";
import { listPagesTool } from "./list-pages.ts";
import { listUsersTool } from "./list-users.ts";
import { listWorkspacesTool } from "./list-workspaces.ts";
import { movePagesTool } from "./move-pages.ts";
import { queryDatabaseTool } from "./query-database.ts";
import { restorePagesTool } from "./restore-pages.ts";
import { search } from "./search.ts";
import { updateDatabaseSchema } from "./update-database-schema.ts";
import { updatePageTool } from "./update-page.ts";
import { updateView } from "./update-view.ts";

export const MCP_TOOLS: readonly ToolDef<z.ZodType, z.ZodType>[] = [
  search,
  fetch,
  queryDatabaseTool,
  listWorkspacesTool,
  listUsersTool,
  getTeamsTool,
  listPagesTool,
  createPagesTool,
  updatePageTool,
  movePagesTool,
  archivePagesTool,
  restorePagesTool,
  createDatabase,
  updateDatabaseSchema,
  createView,
  updateView,
  getCommentsTool,
  createCommentTool,
];

/** Registry in `MCP_TOOL_NAMES` order; `app.ts` passes it to `mcpPlugin`. */
export const tools: readonly ToolDef<z.ZodType, z.ZodType>[] = MCP_TOOLS;

export {
  archivePagesTool,
  createCommentTool,
  createDatabase,
  createPagesTool,
  createView,
  fetch,
  getCommentsTool,
  getTeamsTool,
  listPagesTool,
  listUsersTool,
  listWorkspacesTool,
  movePagesTool,
  queryDatabaseTool,
  restorePagesTool,
  search,
  updateDatabaseSchema,
  updatePageTool,
  updateView,
};
