import { useState } from "react";
import type { BlockAnchor, CommentId, PageId, Thread, ThreadId, UserId } from "@tn/core/contracts";
import { IconChevronDown, Menu, MenuItem, Popover, useAnchor } from "../../common/ui/index.ts";
import { Sheet } from "../../common/ui/Sheet.tsx";
import { Skeleton } from "../../common/ui/Skeleton.tsx";
import { type ThreadQuotes, useThreadQuotes } from "./blockQuotes.ts";
import { clientKey } from "./clientKeys.ts";
import { useOrphans } from "./orphans.ts";
import { useThreadFocus } from "./panelHooks.ts";
import { extendOrder, type PanelEntry, panelEntries, type PanelTab, threadAuthors } from "./sections.ts";
import { type SharedThreadProps, useThreadData } from "./threadProps.ts";
import { commentsStore, useCommentsStore } from "./useStore.ts";
import { ComposeSection } from "./components/ComposeSection.tsx";
import { ThreadView, type ThreadContext } from "./components/ThreadView.tsx";
import "./CommentsPanel.css";

export interface CommentsPanelProps {
  pageId: PageId;
  /** Block chosen from the editor side menu "Comment": the composer anchors a new thread to it. */
  composeBlockId?: BlockAnchor;
  /** Called after the block composer submits or is cancelled. */
  onComposeBlockDone?: () => void;
  onSelectBlock: (blockId: BlockAnchor) => void;
  /** An inline thread's card was chosen: mark its highlight active. */
  onSelectThread?: (threadId: ThreadId) => void;
  /** Where attention goes on open: the page composer, or the thread and comment of a `?thread=` link. */
  focus?: { compose?: boolean; threadId?: string; commentId?: CommentId };
  /** The composer follows the threads and stays at the bottom edge (the phone's comments sheet). */
  dockComposer?: boolean;
  /** A page in Trash: threads can be read and linked, nothing written. */
  readOnly?: boolean;
}

function TabBar({ tab, onTab }: { tab: PanelTab; onTab: (tab: PanelTab) => void }) {
  const tabs: { id: PanelTab; label: string }[] = [
    { id: "open", label: "Open" },
    { id: "resolved", label: "Resolved" },
  ];
  return (
    <div role="tablist" aria-label="Comment status" className="comments-panel__tabs">
      {tabs.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={tab === item.id}
          className="comments-panel__tab"
          onClick={() => onTab(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

interface PersonFilterProps {
  authors: readonly UserId[];
  personId: UserId | undefined;
  nameOf: (id: UserId) => string;
  onPick: (id: UserId | undefined) => void;
}

function PersonFilter({ authors, personId, nameOf, onPick }: PersonFilterProps) {
  const menu = useAnchor();
  const pick = (id: UserId | undefined) => () => {
    menu.close();
    onPick(id);
  };
  return (
    <>
      <button type="button" className="comments-panel__person" aria-label="Filter by person" onClick={menu.toggle}>
        {personId === undefined ? "Everyone" : nameOf(personId)}
        <IconChevronDown size={12} />
      </button>
      {menu.isOpen ? (
        <Popover anchor={menu.anchor} onClose={menu.close} align="end" width={200}>
          {/* Claimed, or the drawer takes this Escape as its own. */}
          <div onKeyDown={(event) => event.key === "Escape" && (event.preventDefault(), menu.close())}>
            <Menu>
              <MenuItem active={personId === undefined} onSelect={pick(undefined)}>
                Everyone
              </MenuItem>
              {authors.map((id) => (
                <MenuItem key={id} active={personId === id} onSelect={pick(id)}>
                  {nameOf(id)}
                </MenuItem>
              ))}
            </Menu>
          </div>
        </Popover>
      ) : null}
    </>
  );
}

/** The order of the list as it was when the panel opened; threads that arrive later go to the end. */
function useFrozenOrder(pageId: PageId, threads: readonly Thread[]): readonly ThreadId[] {
  const [held, setHeld] = useState<{ pageId: PageId; order: readonly ThreadId[] }>({ pageId, order: [] });
  const before = held.pageId === pageId ? held.order : [];
  const order = extendOrder(before, threads);
  if (order !== before || held.pageId !== pageId) setHeld({ pageId, order });
  return order;
}

interface ThreadListProps {
  entries: readonly PanelEntry[];
  shared: SharedThreadProps;
  quotes: ThreadQuotes["quotes"];
  view: { readOnly: boolean; highlighted: string | null; commentId: CommentId | undefined };
  onSelect: (thread: Thread) => void;
  /** The phone sheet: a tapped card opens on its own. */
  onOpen?: (thread: Thread) => void;
}

function contextOf({ thread, kind, orphan }: PanelEntry, quotes: ThreadQuotes["quotes"], onSelect: (thread: Thread) => void): ThreadContext {
  if (kind === "page") return { kind };
  return { kind, quote: quotes[thread.id], orphan, onSelect: orphan === null ? () => onSelect(thread) : undefined };
}

function ThreadList({ entries, shared, quotes, view, onSelect, onOpen }: ThreadListProps) {
  return (
    <>
      {entries.map((entry) => {
        const highlighted = view.highlighted === entry.thread.id;
        return (
          <ThreadView
            key={clientKey(entry.thread.id)}
            {...shared}
            thread={entry.thread}
            context={contextOf(entry, quotes, onSelect)}
            onOpen={onOpen === undefined ? undefined : () => onOpen(entry.thread)}
            readOnly={view.readOnly}
            highlighted={highlighted}
            flashCommentId={highlighted ? view.commentId : undefined}
          />
        );
      })}
    </>
  );
}

/** One thread of the phone's list on its own, with Back to the list. */
function ThreadScreen({ entry, list, onBack }: { entry: PanelEntry; list: Pick<ThreadListProps, "shared" | "quotes" | "view">; onBack: () => void }) {
  const { shared, quotes, view } = list;
  const context: ThreadContext =
    entry.kind === "page" ? { kind: entry.kind } : { kind: entry.kind, quote: quotes[entry.thread.id], orphan: entry.orphan };
  return (
    <Sheet open variant="full" title="Thread" onClose={onBack}>
      <div className="comments-panel__screen">
        <ThreadView {...shared} thread={entry.thread} context={context} readOnly={view.readOnly} />
      </div>
    </Sheet>
  );
}

/** The skeleton of the first load, or the line of an empty tab. */
function StatusRows({ tab, threads, entries }: { tab: PanelTab; threads: number; entries: number }) {
  const loading = useCommentsStore((s) => s.loading);
  if (loading) return threads === 0 ? <Skeleton className="comments-skeleton" label="Loading comments" /> : null;
  if (entries > 0) return null;
  return <p className="comments-panel__status">{tab === "open" ? "No open comments" : "No resolved comments"}</p>;
}

function ErrorRow() {
  const error = useCommentsStore((s) => s.error);
  if (error === null) return null;
  return (
    <p className="comments-panel__error" role="alert">
      {error.message}
      <button type="button" onClick={() => commentsStore.actions.clearError()}>Dismiss</button>
    </p>
  );
}

/** The filtered, ordered list: status tab, person, and which inline threads lost their text. */
function usePanelList(pageId: PageId, threads: readonly Thread[], tab: PanelTab) {
  const [personId, setPersonId] = useState<UserId | undefined>(undefined);
  const order = useFrozenOrder(pageId, threads);
  const { quotes, blockDeleted } = useThreadQuotes(threads);
  const lost = useOrphans();
  const orphaned = new Set([...lost, ...blockDeleted]);
  const entries = panelEntries(threads, { tab, order, personId, orphaned });
  return { entries, quotes, personId, setPersonId };
}

/**
 * Choosing a thread shows its place in the page. `dockComposer` is the phone's comments sheet, which covers the
 * page: there the thread also opens in a view of its own.
 */
function useOwnView(panel: CommentsPanelProps, entries: readonly PanelEntry[]) {
  const [openedId, setOpenedId] = useState<ThreadId | null>(null);
  const sheet = panel.dockComposer === true;
  const select = (thread: Thread): void => {
    if (sheet) setOpenedId(thread.id);
    // A lost thread has no place in the page to show.
    if (entries.some((entry) => entry.thread.id === thread.id && entry.orphan !== null)) return;
    if (thread.blockId !== null) panel.onSelectBlock(thread.blockId);
    panel.onSelectThread?.(thread.id);
  };
  const opened = entries.find((entry) => entry.thread.id === openedId);
  // Gone from the list (resolved, deleted, filtered out): it must not reopen by itself when it comes back.
  if (openedId !== null && opened === undefined) setOpenedId(null);
  return { sheet, select, opened, back: () => setOpenedId(null) };
}

/** The page composer, or the block composer, as the panel's footer. */
function Footer({ panel, shared }: { panel: CommentsPanelProps; shared: SharedThreadProps }) {
  return (
    <ComposeSection
      target={{ pageId: panel.pageId, userId: shared.userId, blockId: panel.composeBlockId }}
      autoFocus={panel.focus?.compose === true}
      docked={panel.dockComposer}
      nameOf={shared.nameOf}
      mentions={shared.mentions}
      onDone={panel.onComposeBlockDone ?? (() => undefined)}
    />
  );
}

export function CommentsPanel(props: CommentsPanelProps) {
  const { pageId, composeBlockId, focus, readOnly = false } = props;
  const { threads, shared } = useThreadData(pageId);
  const [tab, setTab] = useState<PanelTab>("open");
  const { entries, quotes, personId, setPersonId } = usePanelList(pageId, threads, tab);
  const highlighted = useThreadFocus(focus?.threadId, threads, (next) => {
    setTab(next);
    // The linked thread must be in the list, whoever wrote it.
    setPersonId(undefined);
  });
  const composes = !readOnly && (composeBlockId !== undefined || tab === "open");
  const view = { readOnly, highlighted, commentId: focus?.commentId };
  const own = useOwnView(props, entries);
  return (
    <aside className="comments-panel" aria-label="Comments">
      <div className="comments-panel__bar">
        <TabBar tab={tab} onTab={setTab} />
        {threads.length > 0 ? (
          <PersonFilter authors={threadAuthors(threads)} personId={personId} nameOf={shared.nameOf} onPick={setPersonId} />
        ) : null}
      </div>
      <ErrorRow />
      <StatusRows tab={tab} threads={threads.length} entries={entries.length} />
      <ThreadList
        entries={entries}
        shared={shared}
        quotes={quotes}
        view={view}
        onSelect={own.select}
        onOpen={own.sheet ? own.select : undefined}
      />
      {own.opened !== undefined ? <ThreadScreen entry={own.opened} list={{ shared, quotes, view }} onBack={own.back} /> : null}
      {composes ? <Footer panel={props} shared={shared} /> : null}
    </aside>
  );
}
