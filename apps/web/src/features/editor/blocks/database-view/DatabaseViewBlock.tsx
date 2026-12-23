// The `databaseView` block (doc schema v1): stores `databaseId` and `viewId`, renders the live database inline.
// Block type and prop names are contract (team-notes-coding §5); do not rename them.
import { createContext, useContext } from "react";
import type { ReactElement, ReactNode } from "react";
import { createReactBlockSpec } from "@blocknote/react";
import { CollectionId, RowId, ViewId } from "@tn/core/contracts";
import { FIXTURE_WORKSPACE, Link, activeWorkspace, openRow, pagePath } from "../../../../common/routing/index.ts";
import { DatabaseView, databaseSelectors, useDatabase } from "../../../database/index.ts";
import { DatabaseTitle } from "./DatabaseTitle.tsx";
import { keepEventsFromEditor } from "./editorEvents.ts";
import "./DatabaseViewBlock.css";

/** Inline databases nested deeper than this render as a link to the database page instead of a live view. */
const MAX_LIVE_DEPTH = 2;

/** How many inline databases enclose this one in the React tree (0 at the top of an editor). */
const InlineDepth = createContext(0);

export interface DatabaseViewBodyProps {
  /** False in a read-only editor: the title cannot be renamed. */
  editable?: boolean;
  databaseId: string;
  viewId: string;
  onViewChange: (viewId: string) => void;
}

/** The rendered block: a live inline view, or a link when the stored id is unusable or nested too deep. */
export function DatabaseViewBody({ databaseId, viewId, onViewChange, editable = true }: DatabaseViewBodyProps): ReactElement {
  const depth = useContext(InlineDepth);
  const collection = CollectionId.safeParse(databaseId);
  const firstView = useDatabase((s) => (collection.success ? databaseSelectors.bundle(s, collection.data)?.views[0]?.config.id : undefined));
  if (!collection.success) return <div className="database-view-chip">No access</div>;
  const view = ViewId.safeParse(viewId);
  if (depth >= MAX_LIVE_DEPTH) {
    return (
      <Link className="database-view-link" to={pagePath(activeWorkspace() ?? FIXTURE_WORKSPACE, collection.data, view.success ? { v: view.data } : undefined)}>
        Open database
      </Link>
    );
  }
  // A peek over the host page; `peekDb` tells the page route which database the row belongs to.
  const open = (rowId: RowId): void =>
    openRow({ rowId, fullPath: pagePath(activeWorkspace() ?? FIXTURE_WORKSPACE, rowId), viewKey: view.success ? view.data : (firstView ?? collection.data), peekDb: collection.data });
  return (
    <LiveBlock collectionId={collection.data} editable={editable}>
      <InlineDepth.Provider value={depth + 1}>
        <DatabaseView
          collectionId={collection.data}
          viewId={view.success ? view.data : undefined}
          inline
          readOnly={!editable}
          onSelectView={(next) => onViewChange(next)}
          onOpen={open}
        />
      </InlineDepth.Provider>
    </LiveBlock>
  );
}

interface LiveBlockProps {
  collectionId: CollectionId;
  editable: boolean;
  children: ReactNode;
}

/** The block's root: the database title above its view, kept out of the editor's event handling. */
function LiveBlock({ collectionId, editable, children }: LiveBlockProps): ReactElement {
  const bundle = useDatabase((s) => databaseSelectors.bundle(s, collectionId));
  return (
    <div className="database-view-block" contentEditable={false} ref={keepEventsFromEditor}>
      {bundle !== undefined && <DatabaseTitle collectionId={collectionId} title={bundle.collection.title} editable={editable} />}
      {children}
    </div>
  );
}

export const DatabaseViewBlock = createReactBlockSpec(
  {
    type: "databaseView",
    propSchema: { databaseId: { default: "" }, viewId: { default: "" } },
    content: "none",
  },
  {
    render: ({ block, editor }): ReactElement => (
      <DatabaseViewBody
        databaseId={block.props.databaseId}
        viewId={block.props.viewId}
        editable={editor.isEditable}
        onViewChange={(viewId) => editor.updateBlock(block, { props: { viewId } })}
      />
    ),
  },
);
