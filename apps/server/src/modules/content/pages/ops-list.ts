import { CollectionId, PageId, type TeamId } from "@tn/core/contracts";
import { subjectOf, type ServiceCtx } from "../../../db/ctx.ts";
import { AppError } from "../../../errors.ts";
import { op, type Op } from "../../workspaces/index.ts";
import { userOnly, type OpSupport } from "./op-support.ts";
import { getPage, hasCollectionRow, listChildPages, type ChildCursor } from "./repo.ts";

export type ListChildrenInput = ({ teamId: TeamId } | { parentPageId: PageId }) & { limit: number; cursor?: string };
export type ListChildrenResult = { pages: { id: PageId; title: string; isDatabase: boolean }[]; nextCursor: string | null };

const encodeCursor = (c: ChildCursor): string => Buffer.from(`${c.position}|${c.id}`).toString("base64url");

function decodeCursor(raw: string): ChildCursor {
  const [position, id, ...rest] = Buffer.from(raw, "base64url").toString("utf8").split("|");
  const parsedId = PageId.safeParse(id);
  if (rest.length > 0 || !position || !parsedId.success) throw new AppError("VALIDATION_FAILED", "Invalid cursor");
  return { position, id: parsedId.data };
}

async function run(sup: OpSupport, ctx: ServiceCtx, input: ListChildrenInput): Promise<ListChildrenResult> {
  const after = input.cursor === undefined ? null : decodeCursor(input.cursor);
  const r = sup.read(ctx);
  let at: { teamId: TeamId; parentPageId: PageId | null };
  if ("teamId" in input) {
    at = { teamId: input.teamId, parentPageId: null };
  } else {
    const parent = await getPage(r, input.parentPageId);
    if (parent === null) throw new AppError("NOT_FOUND");
    at = { teamId: parent.teamId, parentPageId: parent.id };
  }
  const rows = await listChildPages(r, at, { after, limit: input.limit + 1 });
  const shown = rows.slice(0, input.limit);
  const pages = await Promise.all(
    shown.map(async (row) => ({ id: row.id, title: row.title, isDatabase: await hasCollectionRow(r, CollectionId.parse(row.id)) })),
  );
  const last = shown.at(-1);
  return { pages, nextCursor: rows.length > input.limit && last !== undefined ? encodeCursor(last) : null };
}

/** One level of the page tree. `page.read` on the team or the parent page, so open teams not joined are listable. */
export function listChildrenOp(sup: OpSupport): Op<ListChildrenInput, ListChildrenResult> {
  const facts = (ctx: ServiceCtx, input: ListChildrenInput) => {
    if ("parentPageId" in input) return sup.pageFacts(ctx, input.parentPageId);
    return sup.deps.access.accessFacts(subjectOf(ctx), input.teamId);
  };
  return op("page.read", facts, userOnly((ctx, input) => run(sup, ctx, input)));
}
