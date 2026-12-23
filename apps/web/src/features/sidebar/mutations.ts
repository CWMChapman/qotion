// Optimistic tree writes: apply, await the server, adopt its version, roll back on rejection.
// The store owns state and pending; this file owns one mutation each so neither grows past the SKILL §6 size limits.
import { PageId, type CreatePageInput } from "@tn/core/contracts";
import type { SidebarApi } from "./api.ts";
import { errorMessage } from "./errors.ts";
import {
  fromSummary,
  buildChildren,
  parentKey,
  patchPage,
  positionAfter,
  removeSubtrees,
  restampTeam,
  type TreePage,
  type TreePages,
} from "./tree.ts";
import type { MoveTarget, PendingMap, SidebarContext, SidebarState } from "./types.ts";

export interface SidebarMutationEnv {
  api: SidebarApi;
  ctx(): SidebarContext | null;
  state(): SidebarState;
  /** Rebuilds the children index from the new page map and commits. */
  apply(pages: TreePages, error?: string | null): void;
  pending(): PendingMap;
  newId(): string;
  onError(error: unknown): void;
}

export { errorMessage };

function begin(
  env: SidebarMutationEnv,
  mutation: { kind: "create" | "rename" | "move" | "trash"; pageId: PageId; previous: TreePages },
): string {
  const clientMutationId = env.newId();
  env.pending().set(clientMutationId, { clientMutationId, ...mutation });
  return clientMutationId;
}

function rollback(env: SidebarMutationEnv, clientMutationId: string): void {
  const pending = env.pending().get(clientMutationId);
  if (pending === undefined) return;
  env.apply(pending.previous);
  env.pending().delete(clientMutationId);
}

/** An `afterId` the server knows: an unconfirmed (optimistic) id is replaced by the last confirmed sibling. */
function confirmedAfterId(env: SidebarMutationEnv, page: TreePage, afterId: PageId | null): PageId | null {
  const unconfirmed = new Set([...env.pending().values()].filter((m) => m.kind === "create").map((m) => m.pageId));
  if (afterId === null || !unconfirmed.has(afterId)) return afterId;
  const siblings = buildChildren(env.state().pages)[parentKey(page) ?? ""] ?? [];
  return siblings.filter((id) => !unconfirmed.has(id)).at(-1) ?? null;
}

export async function createPage(
  env: SidebarMutationEnv,
  input: CreatePageInput,
): Promise<PageId | null> {
  const ctx = env.ctx();
  if (ctx === null) return null;
  const state = env.state();
  const clientMutationId = env.newId();
  const tempId = PageId.parse(env.newId());
  const page: TreePage = {
    id: tempId,
    teamId: input.teamId,
    parentType: input.parentPageId === null ? "team" : "page",
    parentPageId: input.parentPageId,
    title: input.title ?? "",
    icon: null,
    position: positionAfter(state.pages, input.afterId),
    version: 0,
  };
  const afterId = confirmedAfterId(env, page, input.afterId);
  env.pending().set(clientMutationId, { clientMutationId, kind: "create", pageId: tempId, previous: state.pages });
  env.apply({ ...state.pages, [tempId]: page }, null);
  try {
    const res = await env.api.create({ ctx, input: { ...input, afterId }, clientMutationId });
    const real = fromSummary(res.page);
    const current = env.state().pages;
    const withoutTemp = { ...current };
    delete withoutTemp[tempId];
    env.apply({ ...withoutTemp, [real.id]: real });
    env.pending().delete(clientMutationId);
    return real.id;
  } catch (err) {
    rollback(env, clientMutationId);
    env.onError(err);
    return null;
  }
}

export async function renamePage(
  env: SidebarMutationEnv,
  pageId: PageId,
  title: string,
): Promise<void> {
  const ctx = env.ctx();
  const page = env.state().pages[pageId];
  if (ctx === null || page === undefined) return;
  const clientMutationId = begin(env, { kind: "rename", pageId, previous: env.state().pages });
  env.apply(patchPage(env.state().pages, pageId, { title }), null);
  try {
    const res = await env.api.rename({ ctx, pageId, title, clientMutationId });
    env.apply(patchPage(env.state().pages, pageId, fromSummary(res.page)));
    env.pending().delete(clientMutationId);
  } catch (err) {
    env.pending().delete(clientMutationId);
    env.apply(patchPage(env.state().pages, pageId, { title: page.title }));
    env.onError(err);
  }
}

export async function movePage(
  env: SidebarMutationEnv,
  pageId: PageId,
  target: MoveTarget,
): Promise<boolean> {
  const ctx = env.ctx();
  const page = env.state().pages[pageId];
  if (ctx === null || page === undefined) return false;
  const clientMutationId = begin(env, { kind: "move", pageId, previous: env.state().pages });
  const optimistic = patchPage(env.state().pages, pageId, {
    teamId: target.teamId,
    parentType: target.parentPageId === null ? "team" : "page",
    parentPageId: target.parentPageId,
    position: positionAfter(env.state().pages, target.afterId),
  });
  env.apply(optimistic, null);
  try {
    const res = await env.api.move({ ctx, pageId, input: target, clientMutationId });
    const moved = patchPage(env.state().pages, pageId, fromSummary(res.page));
    env.apply(restampTeam(moved, res.movedIds, res.page.teamId));
    env.pending().delete(clientMutationId);
    return true;
  } catch (err) {
    rollback(env, clientMutationId);
    env.onError(err);
    return false;
  }
}

export async function trashPage(env: SidebarMutationEnv, pageId: PageId): Promise<readonly PageId[] | null> {
  const ctx = env.ctx();
  if (ctx === null || env.state().pages[pageId] === undefined) return null;
  const clientMutationId = begin(env, { kind: "trash", pageId, previous: env.state().pages });
  env.apply(removeSubtrees(env.state().pages, [pageId]), null);
  try {
    const res = await env.api.trash({ ctx, pageId, clientMutationId });
    env.apply(removeSubtrees(env.state().pages, res.trashedIds));
    env.pending().delete(clientMutationId);
    return res.trashedIds;
  } catch (err) {
    rollback(env, clientMutationId);
    env.onError(err);
    return null;
  }
}

export async function duplicateSidebarPage(env: SidebarMutationEnv, pageId: PageId): Promise<PageId | null> {
  const ctx = env.ctx();
  if (ctx === null || env.api.duplicate === undefined) return null;
  try {
    const res = await env.api.duplicate({
      ctx,
      pageId,
      includeChildren: true,
      clientMutationId: env.newId(),
    });
    const copied = fromSummary(res.page);
    env.apply({ ...env.state().pages, [copied.id]: copied }, null);
    return copied.id;
  } catch (err) {
    env.onError(err);
    return null;
  }
}

export async function restoreSidebarPage(env: SidebarMutationEnv, pageId: PageId): Promise<boolean> {
  const ctx = env.ctx();
  if (ctx === null || env.api.restore === undefined) return false;
  try {
    await env.api.restore({ ctx, pageId, clientMutationId: env.newId() });
    return true;
  } catch (err) {
    env.onError(err);
    return false;
  }
}
