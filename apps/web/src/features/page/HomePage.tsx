import { useEffect, useState, type ReactElement } from "react";
import { useIsMobile } from "../../common/layout/useIsMobile.ts";
import { FIXTURE_WORKSPACE, Link, useDocumentTitle, workspacePath } from "../../common/routing/index.ts";
import {
  IconBolt,
  IconClock,
  IconMoon,
  IconPlus,
  IconSearch,
  IconSettings,
  IconSun,
  IconSunrise,
  IconTemplates,
} from "../../common/ui/index.ts";
import { openSearch } from "../search/index.ts";
import { openTemplates } from "../templates/index.ts";
import { HomeCards, HomeCardsSkeleton } from "./HomeCards.tsx";
import { requestNewPage } from "./newPageRequest.ts";
import { IS_MAC } from "./shortcuts.ts";
import { useLiveRecent } from "./useLiveRecent.ts";
import "./Home.css";

const MAX_CARDS = 8;

function greeting(hour: number): { text: string; Icon: typeof IconSun } {
  if (hour >= 5 && hour < 12) return { text: "Good morning", Icon: IconSunrise };
  if (hour >= 12 && hour < 17) return { text: "Good afternoon", Icon: IconSun };
  return { text: "Good evening", Icon: IconMoon };
}

/** Re-renders when the tab comes back, so a tab left open overnight greets and dates afresh. */
function useRefreshOnReturn(): void {
  const [, setReturns] = useState(0);
  useEffect(() => {
    const onChange = () => {
      if (document.visibilityState === "visible") setReturns((n) => n + 1);
    };
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
}

function GetStarted(): ReactElement {
  const isMobile = useIsMobile();
  const keys = (hint: string) => (isMobile ? null : <kbd className="home-start__keys">{hint}</kbd>);
  return (
    <section className="home-section">
      <p className="home-section-label home-section-label--start">
        <IconBolt size={14} />
        Get started
      </p>
      <div className="home-start">
        <button type="button" className="home-start__row" onClick={requestNewPage}>
          <IconPlus size={18} />
          <span className="home-start__label">New page</span>
          {keys(IS_MAC ? "⌘⇧N" : "Ctrl+Shift+N")}
        </button>
        <button type="button" className="home-start__row" onClick={() => openTemplates()}>
          <IconTemplates size={18} />
          <span className="home-start__label">Start from a template</span>
        </button>
        <button type="button" className="home-start__row" onClick={openSearch}>
          <IconSearch size={18} />
          <span className="home-start__label">Search pages</span>
          {keys(IS_MAC ? "⌘K" : "Ctrl+K")}
        </button>
        <Link className="home-start__row" to={workspacePath(FIXTURE_WORKSPACE, "settings/appearance")}>
          <IconSettings size={18} />
          <span className="home-start__label">Choose a theme</span>
        </Link>
      </div>
    </section>
  );
}

/** Home: a greeting, then the pages visited recently, or a way to get started when there are none. */
export function HomePage(): ReactElement {
  const { entries, checking, edited, loading } = useLiveRecent();
  const recent = entries.slice(0, MAX_CARDS);
  useRefreshOnReturn();
  useDocumentTitle("Home");
  const today = new Date();
  const { text, Icon } = greeting(today.getHours());
  return (
    <div className="home">
      <h1 className="home-greeting">
        <Icon size={28} />
        {text}
      </h1>
      {loading ? null : recent.length === 0 && !checking ? (
        <GetStarted />
      ) : (
        <section className={recent.length === 0 ? "home-section home-section--loading" : "home-section"}>
          <p className="home-section-label">
            <IconClock size={14} />
            {edited && recent.length > 0 ? "Recently edited" : "Recently visited"}
          </p>
          {recent.length === 0 ? <HomeCardsSkeleton /> : <HomeCards entries={recent} now={today.getTime()} />}
        </section>
      )}
    </div>
  );
}
