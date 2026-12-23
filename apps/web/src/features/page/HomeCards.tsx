// Home's "Recently visited" row: one sideways line of cards, with a fade and arrows while it overflows.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactElement } from "react";
import { FIXTURE_WORKSPACE, Link, pagePath } from "../../common/routing/index.ts";
import { IconChevronLeft, IconChevronRight, IconDatabase, IconPage } from "../../common/ui/index.ts";
import type { RecentPageEntry } from "../search/index.ts";
import { sidebarStore } from "../sidebar/index.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const CARD_GAP = 16;

const always = new Intl.RelativeTimeFormat("en", { numeric: "always", style: "narrow" });
const auto = new Intl.RelativeTimeFormat("en", { numeric: "auto", style: "narrow" });
const monthDay = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });

const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);

function visitedAgo(visitedAt: number, now: number): string {
  const age = now - visitedAt;
  if (age < MINUTE) return "Just now";
  if (age < HOUR) return always.format(-Math.floor(age / MINUTE), "minute");
  if (age < 24 * HOUR) return always.format(-Math.floor(age / HOUR), "hour");
  // Calendar days, rounded so a daylight-saving day still counts as one.
  const days = Math.round((midnight(now) - midnight(visitedAt)) / (24 * HOUR));
  if (days === 1) return "Yesterday";
  if (days < 7) return auto.format(-days, "day");
  if (days <= 28) return always.format(-Math.floor(days / 7), "week");
  return monthDay.format(visitedAt);
}

interface HomeCardProps {
  entry: RecentPageEntry;
  database: boolean;
  now: number;
}

function HomeCard({ entry, database, now }: HomeCardProps): ReactElement {
  const title = entry.title === "" ? "Untitled" : entry.title;
  const meta = entry.visitedAt === undefined ? null : visitedAgo(entry.visitedAt, now);
  const Fallback = database ? IconDatabase : IconPage;
  // Link takes no aria-label, so the name is spoken from hidden text and the visible copy is skipped.
  return (
    <Link className="home-card" to={pagePath(FIXTURE_WORKSPACE, entry.pageId)}>
      <span className="home-card__name">{[title, entry.template === true ? "Template" : null, meta === null ? null : `visited ${meta}`].filter((part) => part !== null).join(", ")}</span>
      <span className="home-card__band" aria-hidden="true" />
      <span className="home-card__icon" aria-hidden="true">
        {entry.icon ? entry.icon : <Fallback size={20} />}
      </span>
      <span className="home-card__body" aria-hidden="true">
        <span className={entry.title === "" ? "home-card-title home-card-title--empty" : "home-card-title"}>{title}</span>
        {entry.template === true && <span className="home-card__tag">Template</span>}
        {meta === null ? null : <span className="home-card__meta">{meta}</span>}
      </span>
    </Link>
  );
}

/** Whether the row has more cards before or after the ones in view. */
function useOverflow(count: number, firstId: string | undefined) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const row = ref.current;
    if (row === null) return;
    const left = row.scrollLeft > 1;
    const right = row.scrollLeft + row.clientWidth < row.scrollWidth - 1;
    setEdges((was) => (was.left === left && was.right === right ? was : { left, right }));
  }, []);
  useEffect(() => {
    measure();
    if (ref.current === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [measure, count, firstId]);
  const scrollCards = (direction: 1 | -1) => {
    const row = ref.current;
    const card = row?.firstElementChild;
    if (row === null || !card) return;
    row.scrollBy({ left: direction * 3 * (card.getBoundingClientRect().width + CARD_GAP), behavior: "smooth" });
  };
  return { ref, edges, measure, scrollCards };
}

export function HomeCards({ entries, now }: { entries: readonly RecentPageEntry[]; now: number }): ReactElement {
  const databases = useSyncExternalStore(sidebarStore.subscribe, () => sidebarStore.getState().databaseIds);
  const firstId = entries[0]?.pageId;
  const { ref, edges, measure, scrollCards } = useOverflow(entries.length, firstId);
  return (
    <div className="home-row">
      {/* A new first card gets a new scroller: scroll snap would otherwise follow the old one off the left edge. */}
      <div key={firstId} ref={ref} className={edges.right ? "home-cards home-cards--fade" : "home-cards"} onScroll={measure}>
        {entries.map((entry) => (
          <HomeCard key={entry.pageId} entry={entry} database={databases[entry.pageId] === true} now={now} />
        ))}
      </div>
      {edges.left ? (
        <button type="button" className="home-row__arrow home-row__arrow--left" aria-label="Scroll left" onClick={() => scrollCards(-1)}>
          <IconChevronLeft size={14} />
        </button>
      ) : null}
      {edges.right ? (
        <button type="button" className="home-row__arrow home-row__arrow--right" aria-label="Scroll right" onClick={() => scrollCards(1)}>
          <IconChevronRight size={14} />
        </button>
      ) : null}
    </div>
  );
}

/** Stands for the row while the first check is out; stays invisible if that is quick. */
export function HomeCardsSkeleton(): ReactElement {
  return (
    <div className="home-cards" role="status" aria-label="Loading recently visited">
      <div className="home-card-skeleton" />
      <div className="home-card-skeleton" />
      <div className="home-card-skeleton" />
    </div>
  );
}
