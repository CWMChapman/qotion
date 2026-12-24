import type { CollectionId, PageId } from "@tn/core/contracts";
import { createNamer } from "./paths.ts";
import type { ExportPage } from "./repo.ts";

/** A page, database or row and where it goes: `path` has no extension; its subpages live in the folder of that name. */
export type ExportNode = ExportPage & { path: string };
export type ExportPlan = { nodes: ExportNode[]; byId: Map<string, ExportNode> };

export type PlanRoots = { folder: string; pages: readonly ExportPage[] }[];

type Children = { of(page: ExportPage): readonly ExportPage[] };

/** Who sits under whom: rows under their database, everything else under its parent page. */
export function childIndex(pages: readonly ExportPage[]): Children {
  const index = new Map<PageId | CollectionId, ExportPage[]>();
  for (const page of pages) {
    const parent = page.collectionId ?? page.parentPageId;
    if (parent === null) continue;
    const list = index.get(parent);
    if (list === undefined) index.set(parent, [page]);
    else list.push(page);
  }
  return { of: (page) => index.get(page.id) ?? [] };
}

/** Gives every page under the roots its path, parents before children. No recursion: a tree may be deep. */
export function planExport(roots: PlanRoots, children: Children): ExportPlan {
  const nameIn = createNamer();
  const plan: ExportPlan = { nodes: [], byId: new Map() };
  const stack = roots.flatMap(({ folder, pages }) => pages.map((page) => ({ folder, page }))).reverse();
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const { folder, page } = next;
    if (plan.byId.has(page.id)) continue;
    const node: ExportNode = { ...page, path: nameIn(folder, page.title) };
    plan.nodes.push(node);
    plan.byId.set(page.id, node);
    for (const child of [...children.of(page)].reverse()) stack.push({ folder: `${node.path}/`, page: child });
  }
  return plan;
}

