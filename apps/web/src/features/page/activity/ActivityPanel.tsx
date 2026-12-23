import { useEffect, useMemo, useRef } from "react";
import type { ReactElement } from "react";
import type { PageId } from "@tn/core/contracts";
import { IconClose } from "../../../common/ui/index.ts";
import { useFocusTrap } from "../../../common/ui/useFocusTrap.ts";
import { useAccount } from "../../account/index.ts";
import type { ActivityContext } from "./api.ts";
import { relativeTime } from "../../../common/time/relativeTime.ts";
import { activityActions, formatActivityAction, formatActor } from "./store.ts";
import { useActivity } from "./useStore.ts";
import "./ActivityPanel.css";

export interface ActivityPanelProps {
  pageId: PageId;
  onClose: () => void;
}

/** Slide-over panel showing chronological page activity with "Load more" pagination. */
export function ActivityPanel({ pageId, onClose }: ActivityPanelProps): ReactElement {
  const { accountIndex, userId, workspace } = useAccount();
  const ctx = useMemo<ActivityContext>(
    () => ({ account: accountIndex, userId, workspaceId: workspace.id }),
    [accountIndex, userId, workspace.id],
  );
  const items = useActivity((s) => s.items);
  const nextBefore = useActivity((s) => s.nextBefore);
  const loading = useActivity((s) => s.loading);
  const loadingMore = useActivity((s) => s.loadingMore);
  const error = useActivity((s) => s.error);

  useEffect(() => {
    void activityActions.load(pageId, ctx);
    return () => activityActions.reset();
  }, [pageId, ctx]);

  const panel = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useFocusTrap(panel, { onEscape: onClose, initialFocus: closeButton });
  // The menu item that opened the panel is gone by now, so focus goes back to the "..." button beside it.
  useEffect(() => {
    const host = panel.current?.parentElement?.parentElement;
    return () => host?.querySelector<HTMLElement>('button[aria-label="Page actions"]')?.focus();
  }, []);

  return (
    <div className="activity-panel__backdrop" onClick={onClose}>
      <aside
        ref={panel}
        className="activity-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Page activity"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="activity-panel__header">
          <h2 className="activity-panel__title">Activity</h2>
          <button ref={closeButton} type="button" className="activity-panel__close" aria-label="Close activity" onClick={onClose}>
            <IconClose size={14} />
          </button>
        </header>
        <div className="activity-panel__body">
          {error !== null && (
            <p role="alert" className="activity-panel__error">
              {error}
            </p>
          )}
          {loading && items.length === 0 ? (
            <p className="activity-panel__status">Loading activity…</p>
          ) : items.length === 0 ? (
            <p className="activity-panel__status">No activity yet.</p>
          ) : (
            <ul className="activity-panel__list">
              {items.map((item) => (
                <li key={item.seq} className="activity-panel__row">
                  <span className="activity-panel__actor">{formatActor(item.actor)}</span>
                  {" · "}
                  <span className="activity-panel__verb">{formatActivityAction(item)}</span>
                  {item.quote !== undefined && <span className="activity-panel__quote"> on “{item.quote}”</span>}
                  {" · "}
                  <time className="activity-panel__time" dateTime={item.at}>
                    {relativeTime(item.at)}
                  </time>
                </li>
              ))}
            </ul>
          )}
          {nextBefore !== null && (
            <button
              type="button"
              className="activity-panel__more"
              disabled={loadingMore}
              onClick={() => void activityActions.loadMore()}
            >
              {loadingMore ? "Loading…" : "Load more"}
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}
