import { PageId, type ThreadId, type UserId, type WorkspaceId } from "@tn/core/contracts";
import { SideMenuController } from "@blocknote/react";
import { useMemo, useReducer, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import { NeedsConnection } from "../../common/ui/NeedsConnection.tsx";
import { Skeleton } from "../../common/ui/Skeleton.tsx";
import { SlashMenu } from "./blocks/database-view/SlashMenu.tsx";
import type { InlineAnchor, InlineThread } from "../comments/index.ts";
import { createMentionSearch } from "./mentions/api.ts";
import { MentionMenu } from "./mentions/MentionMenu.tsx";
import { BlankSlot } from "./BlankSlot.tsx";
import { BlockFocus } from "./comments/BlockFocus.tsx";
import { blockSideMenu } from "./comments/BlockSideMenu.tsx";
import { CommentLayer } from "./comments/CommentLayer.tsx";
import type { OpenThreads } from "./comments/rangeChannel.ts";
import { BlockCommandMenu } from "./BlockCommandMenu.tsx";
import { blockHandleMenu, DuplicateShortcut } from "./BlockHandleMenu.tsx";
import { HostPageContext } from "./duplicateDatabases.ts";
import { CommentShortcut } from "./CommentShortcut.tsx";
import { BlockMoveContext, moveAfterSync, type MoveBlocksHandler } from "./moveBlocks.ts";
import { SelectionToolbar } from "./SelectionToolbar.tsx";
import { PresenceBar } from "./components/PresenceBar.tsx";
import { ReadOnlyBanner } from "./components/ReadOnlyBanner.tsx";
import { createSessionStore } from "./collab/session.ts";
import { awarenessUser } from "./collab/user.ts";
import { INITIAL_WRITE_STATE, nextWriteState } from "./collab/writeState.ts";
import { EditorSurface } from "./EditorSurface.tsx";
import { MentionNamesContext } from "./inline/Mention.tsx";
import { uploadFile } from "../../common/files/upload.ts";

export interface CollabEditorProps {
  pageId: string;
  workspaceId: WorkspaceId;
  workspaceSlug?: string;
  account: number;
  userId: UserId;
  /** Display name for the local awareness state (the server overwrites it with the session name). */
  userName: string;
  /** userId -> name, for rendering mentions. */
  memberNames?: ReadonlyMap<string, string>;
  /** The page's open inline threads: highlighted, and counted in the margin (`data-comment-count`). */
  inlineThreads?: readonly InlineThread[];
  activeThreadId?: ThreadId | null | undefined;
  /** The selection being commented, until it is posted or cancelled. */
  draftAnchor?: InlineAnchor | null | undefined;
  /** A click on a highlight or a margin count. */
  onOpenThreads?: OpenThreads | undefined;
  /** Starts a comment on a text selection. */
  onCommentRange?: ((anchor: InlineAnchor) => void) | undefined;
  /** Block to move the cursor to and highlight; a new value focuses again. */
  focusBlockId?: string;
  /** Opens a thread on a block from the side menu. Keep the reference stable (the side menu remounts when it changes). */
  onCommentBlock?: (blockId: string) => void;
  /** Offers "Move to" on blocks; called once the server has every local edit. Keep the reference stable. */
  onMoveBlocks?: MoveBlocksHandler | undefined;
  /** Shown under the first line while the body can be written and holds nothing. */
  whileBlank?: ((isBlank: () => boolean) => ReactNode) | undefined;
}

const NO_NAMES: ReadonlyMap<string, string> = new Map();
const NO_THREADS: readonly InlineThread[] = [];

/** Live page body: one Y.Doc and one /collab connection per page, torn down with the component. */
export function CollabEditor(props: CollabEditorProps): ReactElement | null {
  const { pageId, workspaceId, workspaceSlug, account, userId, userName, memberNames, focusBlockId, onCommentBlock, onMoveBlocks } = props;
  const [writeState, dispatch] = useReducer(nextWriteState, INITIAL_WRITE_STATE);
  const store = useMemo(
    () => createSessionStore({ pageId, workspaceId, account, userId, onStateless: dispatch }),
    [pageId, workspaceId, account, userId],
  );
  const session = useSyncExternalStore(store.subscribe, store.get);
  const search = useMemo(() => createMentionSearch({ account, pageId }), [account, pageId]);
  const pagePath = workspaceSlug === undefined ? undefined : `/u/${account}/w/${workspaceSlug}/p/${pageId}`;
  const sideMenu = useMemo(
    () => blockSideMenu(blockHandleMenu({ onCommentBlock, pagePath })),
    [onCommentBlock, pagePath],
  );

  const user = useMemo(() => awarenessUser(userId, userName), [userId, userName]);
  const upload = useMemo(
    () => (file: File): Promise<string> => uploadFile({ workspaceId, pageId, file, account, userId }),
    [workspaceId, pageId, account, userId],
  );
  const awareness = session?.provider.awareness ?? null;
  const parsedPageId = useMemo(() => {
    const parsed = PageId.safeParse(pageId);
    return parsed.success ? parsed.data : undefined;
  }, [pageId]);
  const workspace = useMemo(
    () => (workspaceSlug === undefined ? undefined : { n: String(account), slug: workspaceSlug }),
    [account, workspaceSlug],
  );
  const provider = session?.provider;
  const moveBlocks = useMemo(() => {
    if (onMoveBlocks === undefined || provider === undefined) return undefined;
    return (editor: Parameters<typeof moveAfterSync>[0]["editor"], ids: readonly string[]) =>
      void moveAfterSync({ editor, provider, onMove: onMoveBlocks }, ids);
  }, [onMoveBlocks, provider]);
  const loading = <Skeleton className="editor-skeleton" label="Loading editor" />;
  if (session === null || awareness === null) return loading;
  if (session.needsConnection) return <NeedsConnection />;
  // Mounting on the still-empty doc would write a second root block group into it (position errors, empty page).
  if (!session.ready) return loading;

  return (
    <div className="collab-editor">
      <MentionNamesContext.Provider value={memberNames ?? NO_NAMES}>
        <ReadOnlyBanner state={writeState} />
        <PresenceBar awareness={awareness} />
        <BlankSlot doc={session.doc} editable={writeState.writable} isSynced={() => session.synced && session.provider.synced} render={props.whileBlank} />
        <HostPageContext.Provider value={pageId}>
          <BlockMoveContext.Provider value={moveBlocks}>
            <EditorSurface
              doc={session.doc}
              awareness={awareness}
              user={user}
              editable={writeState.writable}
              uploadFile={upload}
            >
              <MentionMenu search={search} />
              <SlashMenu pageId={parsedPageId} workspace={workspace} />
              <BlockFocus blockId={focusBlockId} />
              <SideMenuController sideMenu={sideMenu} />
              <DuplicateShortcut />
              <BlockCommandMenu onCommentBlock={onCommentBlock} onCommentRange={props.onCommentRange} pagePath={pagePath} />
              <CommentShortcut onCommentBlock={onCommentBlock} onCommentRange={props.onCommentRange} />
              <SelectionToolbar onCommentBlock={onCommentBlock} onCommentRange={props.onCommentRange} pagePath={pagePath} />
              <CommentLayer
                doc={session.doc}
                awareness={awareness}
                threads={props.inlineThreads ?? NO_THREADS}
                activeThreadId={props.activeThreadId}
                draftAnchor={props.draftAnchor}
                onOpenThreads={props.onOpenThreads}
                onCommentBlock={onCommentBlock}
                onCommentRange={props.onCommentRange}
              />
            </EditorSurface>
          </BlockMoveContext.Provider>
        </HostPageContext.Provider>
      </MentionNamesContext.Provider>
    </div>
  );
}
