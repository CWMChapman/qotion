import type { UserId } from "@tn/core/contracts";
import type { MouseEvent, ReactElement } from "react";
import { type FailedItem, failedKey } from "../../../common/offline/db.ts";
import { describeFailed, discardFailed, retryFailed } from "../../../common/offline/failed.ts";
import { Popover, useAnchor } from "../../../common/ui/index.ts";
import { useAccountStore } from "../../account/index.ts";
import { failedInScope, indicatorLabel } from "../store.ts";
import { useOfflineStore } from "../useStore.ts";
import "./OfflineIndicator.css";

interface IndicatorPopoverProps {
  anchor: HTMLElement | null;
  failed: readonly FailedItem[];
  userId: UserId | null;
  overwrote: number;
  onClose: () => void;
}

/** The acted-on line unmounts: focus moves to a neighbouring line first, or to the popover body after the last one. */
function keepFocusInPopover(button: HTMLElement): void {
  const line = button.closest("li");
  const neighbour = line?.nextElementSibling ?? line?.previousElementSibling;
  const target =
    neighbour?.querySelector<HTMLElement>(".offline-indicator__action") ??
    button.closest<HTMLElement>("[data-focus-fallback]");
  target?.focus();
}

function FailedLine({ item, userId, onResolve }: { item: FailedItem; userId: UserId; onResolve: () => void }): ReactElement {
  const { what, why } = describeFailed(item);
  const run = (action: typeof retryFailed, event: MouseEvent<HTMLButtonElement>): void => {
    keepFocusInPopover(event.currentTarget);
    onResolve();
    void action(userId, failedKey(item)).catch((err: unknown) => console.error("could not resolve a failed change", err));
  };
  return (
    <li className="offline-indicator__item">
      <span className="offline-indicator__item-what">{what}</span>
      <span className="offline-indicator__item-why">{why}</span>
      <span className="offline-indicator__item-actions">
        {item.method !== undefined && (
          <button type="button" className="offline-indicator__action" onClick={(e) => run(retryFailed, e)}>
            Retry
          </button>
        )}
        <button type="button" className="offline-indicator__action" onClick={(e) => run(discardFailed, e)}>
          Discard
        </button>
      </span>
    </li>
  );
}

function IndicatorPopover({ anchor, failed, userId, overwrote, onClose }: IndicatorPopoverProps): ReactElement {
  return (
    <Popover anchor={anchor} onClose={onClose} mobile="anchored" align="end" width={280} className="offline-indicator__popover">
      <div tabIndex={-1} data-focus-fallback>
        {overwrote > 0 && (
          <p className="offline-indicator__notice">An offline edit replaced a newer change</p>
        )}
        {failed.length > 0 && userId !== null && (
          <div className="offline-indicator__section">
            <p className="offline-indicator__title">Couldn&apos;t sync</p>
            <ul className="offline-indicator__list">
              {failed.map((item) => (
                <FailedLine
                  key={failedKey(item)}
                  item={item}
                  userId={userId}
                  // The last line takes the popover with it, so it does not reopen on the next failure.
                  onResolve={failed.length === 1 && overwrote === 0 ? onClose : () => {}}
                />
              ))}
            </ul>
          </div>
        )}
      </div>
    </Popover>
  );
}

/** Displays offline/syncing status, failed outbox items, and overwrite notices. */
export function OfflineIndicator(): ReactElement | null {
  const online = useOfflineStore((s) => s.online);
  const reachable = useOfflineStore((s) => s.reachable);
  const pending = useOfflineStore((s) => s.pending);
  const overdue = useOfflineStore((s) => s.overdue);
  const allFailed = useOfflineStore((s) => s.failed);
  const userId = useAccountStore((s) => s.current?.user.userId ?? null);
  const workspaceId = useAccountStore((s) => s.workspace?.workspace.id ?? null);
  const failed = failedInScope(allFailed, { userId, workspaceId });
  const overwrote = useOfflineStore((s) => s.overwrote);
  const { anchor, toggle, close } = useAnchor();

  const label = indicatorLabel({ online, pending, reachable, overdue });
  const hasDetails = failed.length > 0 || overwrote > 0;
  if (label === null && !hasDetails) return null;

  const pillText = label ?? (failed.length > 0 ? `Couldn't sync (${failed.length})` : "Sync notice");
  const connectedTone = reachable ? "syncing" : "unreachable";
  const toneClass = `offline-indicator__pill--${online ? connectedTone : "offline"}`;

  return (
    <div className="offline-indicator" role="status">
      {hasDetails ? (
        <button
          type="button"
          className={`offline-indicator__pill offline-indicator__pill--interactive ${toneClass}`}
          onClick={toggle}
          aria-expanded={anchor !== null}
        >
          {pillText}
        </button>
      ) : (
        <span className={`offline-indicator__pill ${toneClass}`}>{pillText}</span>
      )}
      {anchor !== null && hasDetails && (
        <IndicatorPopover anchor={anchor} failed={failed} userId={userId} overwrote={overwrote} onClose={close} />
      )}
    </div>
  );
}
