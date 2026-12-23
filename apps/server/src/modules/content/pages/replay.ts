import { PageId } from "@tn/core/contracts";
import { AppError } from "../../../errors.ts";
import { getPage, type Handle, type PageRow } from "./repo.ts";

/** A replay returns current state: the page as it is now (404 when it is gone since). */
export async function currentPage(h: Handle, targetId: string): Promise<PageRow> {
  const row = await getPage(h, PageId.parse(targetId));
  if (row === null) throw new AppError("NOT_FOUND");
  return row;
}
