import type {
  CreatePageInput,
  CreateTeamRequest,
  FavoriteItem,
  PageId,
  ParentType,
  TeamId,
  TeamRef,
  UserId,
  ViewId,
  ViewType,
  WorkspaceId,
} from "@tn/core/contracts";
import type { TreePage, TreePages } from "./tree.ts";

export type { MoveTarget } from "./tree.ts";

export interface ParentRef {
  parentType: ParentType;
  parentPageId: PageId | null;
  teamId: TeamId;
}

export interface SidebarStore {
  getState(): SidebarState;
  subscribe(listener: () => void): () => void;
  actions: {
    setContext(ctx: SidebarContext | null): Promise<void>;
    load(): Promise<void>;
    loadCollectionViews(pageId: PageId): Promise<void>;
    create(input: CreatePageInput): Promise<PageId | null>;
    createTeam(input: CreateTeamRequest): Promise<TeamRef | null>;
    rename(pageId: PageId, title: string): Promise<void>;
    move(pageId: PageId, target: import("./tree.ts").MoveTarget): Promise<void>;
    trash(pageId: PageId): Promise<void>;
    restore(pageId: PageId): Promise<void>;
    duplicate(pageId: PageId): Promise<PageId | null>;
    addFavorite(pageId: PageId): Promise<void>;
    removeFavorite(pageId: PageId): Promise<void>;
    reorderFavorite(pageId: PageId, afterPageId: PageId | null): Promise<void>;
    setExpanded(pageId: PageId, open: boolean): void;
    reveal(pageIds: readonly PageId[]): void;
    undoMove(move: LastMove): Promise<void>;
    leaveTeam(teamId: TeamId): Promise<void>;
    showToast(message: string): void;
    reset(): void;
  };
  selectors: {
    childrenOf(state: SidebarState, parent: ParentRef): readonly PageId[];
    page(state: SidebarState, id: PageId): TreePage | undefined;
    isFavorite(state: SidebarState, id: PageId): boolean;
  };
}

export interface SidebarViewRef {
  id: ViewId;
  name: string;
  type: ViewType | "unknown";
  position: string;
}

/** The active account and workspace the tree reads and writes in. */
export interface SidebarContext {
  account: number;
  userId: UserId;
  workspaceId: WorkspaceId;
}

/** Normalized tree: pages by id plus the id list per parent, both rebuilt on every commit. */
export interface SidebarState {
  teams: readonly TeamRef[];
  pages: TreePages;
  children: Readonly<Record<string, readonly PageId[]>>;
  databaseIds: Readonly<Record<PageId, true>>;
  /** Inline databases: for the table icon only. */
  inlineDatabaseIds?: Readonly<Record<PageId, true>>;
  /** Whose localStorage memory this tree uses. */
  scope?: Pick<SidebarContext, "userId" | "workspaceId"> | null;
  viewsByPage: Readonly<Record<PageId, readonly SidebarViewRef[]>>;
  favorites: readonly FavoriteItem[];
  /** The page the last Move to Trash removed; Cmd/Ctrl+Z restores it while set. */
  lastTrashed: PageId | null;
  /** The last move, undone by its toast or Cmd/Ctrl+Z. */
  lastMove?: LastMove | null;
  /** Pages whose child rows are shown; kept in the store so re-mounting a row keeps it open. */
  expanded: Readonly<Record<string, true>>;
  loading: boolean;
  loaded: boolean;
  error: string | null;
}

export interface LastMove {
  pageId: PageId;
  back: import("./tree.ts").MoveTarget;
}

export type MutationKind = "create" | "rename" | "move" | "trash";

/** A write in flight; `previous` is the page map to restore when the server rejects it. */
export interface PendingMutation {
  clientMutationId: string;
  kind: MutationKind;
  /** The local id (the temporary one for a create that has not echoed yet). */
  pageId: PageId;
  previous: TreePages;
}

export type PendingMap = Map<string, PendingMutation>;
