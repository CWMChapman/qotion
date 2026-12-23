import { useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import { PageId, type Collection, type PageDetail, type TeamId } from "@tn/core/contracts";
import { Link, pagePath, workspacePath } from "../../../common/routing/index.ts";
import { IconDatabase, IconTeamspace } from "../../../common/ui/index.ts";
import { useAccount } from "../../account/index.ts";
import { useDatabase } from "../../database/index.ts";
import { sidebarStore } from "../../sidebar/index.ts";
import { rowCollectionOf } from "../rowCollection.ts";
import { usePage } from "../useStore.ts";
import { AncestorsCrumb, type Ancestor } from "./AncestorsCrumb.tsx";

interface WsRef {
  n: string;
  slug: string;
}

type TreePages = ReturnType<typeof sidebarStore.getState>["pages"];

interface Trail {
  id: PageId;
  title: string;
  icon: string | null;
}

/** `id` and its ancestors, root first, from the sidebar tree. */
function treeTrail(pages: TreePages, id: PageId | null): Trail[] {
  const trail: Trail[] = [];
  let node = id === null ? undefined : pages[id];
  while (node !== undefined && trail.length < 20) {
    trail.unshift({ id: node.id, title: node.title, icon: node.icon });
    node = node.parentPageId === null ? undefined : pages[node.parentPageId];
  }
  return trail;
}

function CrumbLabel({ icon, title }: { icon: ReactNode; title: string }): ReactElement {
  return (
    <>
      {icon !== null && (
        <span className="crumb__icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <span className="crumb__label">{title === "" ? "Untitled" : title}</span>
    </>
  );
}

function PageCrumb({ crumb }: { crumb: Ancestor }): ReactElement {
  return (
    <span className="crumb-wrap">
      <span className="crumb-sep">/</span>
      <Link className="crumb" to={crumb.to}>
        <CrumbLabel icon={crumb.icon} title={crumb.title} />
      </Link>
    </span>
  );
}

function LockIcon(): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="3" y="7" width="10" height="7" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  );
}

/** First crumb: "Private", the teamspace's name, or the workspace name until the tree has loaded. */
function useRootCrumb(ws: WsRef, teamId: TeamId | null): Ancestor {
  const account = useAccount();
  const team = useSyncExternalStore(sidebarStore.subscribe, () =>
    sidebarStore.getState().teams.find((item) => item.id === teamId),
  );
  const isPrivate = team?.kind === "personal";
  const icon = team === undefined ? null : isPrivate ? <LockIcon /> : <IconTeamspace size={16} />;
  return { to: workspacePath(ws), icon, title: isPrivate ? "Private" : (team?.name ?? account.workspace.name) };
}

function RootCrumb({ crumb }: { crumb: Ancestor }): ReactElement {
  return (
    <span className="crumb-wrap">
      <Link className="crumb" to={crumb.to}>
        <CrumbLabel icon={crumb.icon} title={crumb.title} />
      </Link>
    </span>
  );
}

interface TrailProps {
  root: Ancestor;
  ancestors: Ancestor[];
  icon: ReactNode;
  title: string;
}

function Crumbs({ root, ancestors, icon, title }: TrailProps): ReactElement {
  return (
    <>
      <RootCrumb crumb={root} />
      {ancestors.map((crumb) => (
        <PageCrumb key={crumb.to} crumb={crumb} />
      ))}
      <span className="crumb-wrap">
        <span className="crumb-sep">/</span>
        <AncestorsCrumb ancestors={[root, ...ancestors]}>
          <CrumbLabel icon={icon} title={title} />
        </AncestorsCrumb>
      </span>
    </>
  );
}

/** The ancestors of a database row: those of its database, then the database itself. */
function rowAncestors(
  ws: WsRef,
  pages: TreePages,
  { dbPageId, collection }: { dbPageId: PageId; collection: Collection | undefined },
): Ancestor[] {
  const dbPage = pages[dbPageId];
  const parentId = collection?.parentPageId ?? dbPage?.parentPageId ?? null;
  const database = { id: dbPageId, title: collection?.title ?? dbPage?.title ?? "", icon: dbPage?.icon ?? null };
  return [...treeTrail(pages, parentId), database].map(({ id, title, icon }) => ({ to: pagePath(ws, id), title, icon }));
}

function pageAncestors(ws: WsRef, pages: TreePages, detail: PageDetail): Ancestor[] {
  const crumbs = detail.breadcrumbs.at(-1)?.id === detail.page.id ? detail.breadcrumbs.slice(0, -1) : detail.breadcrumbs;
  return crumbs.map((crumb) => ({
    to: pagePath(ws, crumb.id),
    title: pages[crumb.id]?.title ?? crumb.title,
    icon: pages[crumb.id]?.icon ?? null,
  }));
}

/** The page's title in the crumb; an untitled template reads like its title placeholder. */
function crumbTitle({ page }: PageDetail, draftTitle: string | null): string {
  const typed = draftTitle ?? page.title;
  return page.isTemplate === true && typed === "" ? "New page" : typed;
}

/** Top-bar breadcrumb for `/p/:pageId`: `<Private | Teamspace> / ancestors / page`, with the database before a row. */
export function PageTopBarCrumbs({ pageId }: { pageId: string }): ReactElement | null {
  const account = useAccount();
  const parsed = PageId.safeParse(pageId);
  const id = parsed.success ? parsed.data : null;
  const detail = usePage((s) => (id !== null && s.detail?.page.id === id ? s.detail : null));
  const draftTitle = usePage((s) => s.draftTitle);
  const loading = usePage((s) => id !== null && s.detail?.page.id !== id && (s.pageId !== id || s.loading));
  const collectionId = detail === null ? null : rowCollectionOf(detail.page);
  const collection = useDatabase((s) => (collectionId !== null ? s.collections[collectionId] : undefined));
  const pages = useSyncExternalStore(sidebarStore.subscribe, () => sidebarStore.getState().pages);

  const ws: WsRef = { n: String(account.accountIndex), slug: account.workspace.slug };
  const root = useRootCrumb(ws, detail?.page.teamId ?? null);

  // No stand-in crumb while loading: the workspace name would flash before the real trail.
  if (loading) return null;
  if (detail === null) return <RootCrumb crumb={root} />;
  const title = crumbTitle(detail, draftTitle);
  const databaseIcon = detail.isDatabase === true ? <IconDatabase size={16} /> : null;
  if (collectionId !== null) {
    const ancestors = rowAncestors(ws, pages, { dbPageId: PageId.parse(collectionId), collection });
    return <Crumbs root={root} ancestors={ancestors} icon={detail.page.icon} title={title} />;
  }
  return <Crumbs root={root} ancestors={pageAncestors(ws, pages, detail)} icon={detail.page.icon ?? databaseIcon} title={title} />;
}
