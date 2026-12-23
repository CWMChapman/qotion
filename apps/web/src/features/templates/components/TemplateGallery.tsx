import { useCallback, useEffect, useId, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import type { PageSummary, PageTemplate, TeamId } from "@tn/core/contracts";
import { useIsMobile } from "../../../common/layout/useIsMobile.ts";
import { IconClose, IconImport, Sheet, useFocusTrap } from "../../../common/ui/index.ts";
import { Skeleton } from "../../../common/ui/Skeleton.tsx";
import type { TemplatesContext } from "../api.ts";
import { templatesStore, type ReplacedPage, type AppliedPage } from "../store.ts";
import { useConnected, useTemplates } from "../useStore.ts";
import { NotionImport, type NotionImportProps } from "./NotionImport.tsx";
import { TeamSelect, type TemplateTeam } from "./TeamSelect.tsx";
import { TemplateList } from "./TemplateList.tsx";
import { TemplatePreview } from "./TemplatePreview.tsx";
import "./TemplateGallery.css";

export interface TemplateGalleryProps {
  ctx: TemplatesContext;
  /** Where a new page may go. */
  teams: readonly TemplateTeam[];
  defaultTeamId: TeamId | null;
  /** What the Notion import guide needs besides the teams. */
  notion: Pick<NotionImportProps, "workspace" | "connectPath" | "available">;
  onCreated: (page: PageSummary, o: { replaces: ReplacedPage | null } & Pick<AppliedPage, "late" | "blank">) => void;
}

/** The gallery's own props, and the one place picked for templates and the import alike. */
type GalleryProps = TemplateGalleryProps & Pick<NotionImportProps, "teamId" | "onPickTeam">;

const OFFLINE = "You're offline. Using a template needs a connection.";

/** The apply button's state and action for one template. */
function useApply({ ctx, teams, teamId, onPickTeam, onCreated }: GalleryProps) {
  const replaces = useTemplates((s) => s.replaces);
  const applying = useTemplates((s) => s.applying);
  const error = useTemplates((s) => s.applyError);
  const connected = useConnected();

  const use = async (template: PageTemplate): Promise<void> => {
    const to = replaces === null
      ? teamId !== null && { teamId, parentPageId: null, afterId: null }
      : { teamId: replaces.teamId, parentPageId: replaces.parentPageId, afterId: replaces.pageId };
    if (to === false) return;
    const applied = await templatesStore.apply(ctx, template.id, to);
    if (applied === null) return;
    if (!applied.late) templatesStore.close();
    onCreated(applied.page, { replaces, late: applied.late, blank: applied.blank });
  };
  const problem = connected ? error : OFFLINE;
  return { use, applying, problem, disabled: applying || !connected || (replaces === null && teamId === null), teams, teamId, onPickTeam, replaces };
}

/** Where the page goes: the blank page's place, the one team there is, or a choice. */
function Destination({ apply }: { apply: ReturnType<typeof useApply> }): ReactElement | null {
  const { teams, teamId, onPickTeam, replaces, applying } = apply;
  if (replaces !== null) return <span className="template-gallery__replaces">Replaces this blank page</span>;
  return <TeamSelect teams={teams} teamId={teamId} disabled={applying} onPick={onPickTeam} />;
}

function UseBar({ template, apply }: { template: PageTemplate; apply: ReturnType<typeof useApply> }): ReactElement {
  const { problem, applying, disabled } = apply;
  return (
    <div className="template-gallery__bar">
      {problem !== null && <p className="template-gallery__problem" role="alert">{problem}</p>}
      <Destination apply={apply} />
      <button type="button" className="template-gallery__use" disabled={disabled} onClick={() => void apply.use(template)}>
        {applying ? "Adding…" : "Use template"}
      </button>
    </div>
  );
}

function Unready({ onRetry }: { onRetry: () => void }): ReactElement {
  const error = useTemplates((s) => s.loadError);
  if (error === null) return <Skeleton className="template-gallery__loading" label="Loading templates" />;
  return (
    <div className="template-gallery__failed" role="alert">
      <p>{error}</p>
      <button type="button" className="btn-ghost" onClick={onRetry}>Try again</button>
    </div>
  );
}

const IMPORT_TITLE = "Import from Notion";

/** Below the templates: a page of the user's own can be a starting point too. */
function ImportItem({ detailed = false }: { detailed?: boolean }): ReactElement {
  const importing = useTemplates((s) => s.shown?.kind === "notion-import");
  return (
    <div className={detailed ? "template-list-nav template-list-nav--detailed template-list-nav--import" : "template-list-nav template-list-nav--import"}>
      <button type="button" className="template-list-nav__item" aria-current={importing && !detailed ? "true" : undefined} onClick={() => templatesStore.show({ kind: "notion-import" })}>
        <span className="template-list-nav__icon" aria-hidden="true"><IconImport size={detailed ? 24 : 18} /></span>
        <span className="template-list-nav__name">{IMPORT_TITLE}</span>
        {detailed && <span className="template-list-nav__about">Copy a page or a template with your AI app.</span>}
      </button>
    </div>
  );
}

function ImportPanel({ props }: { props: GalleryProps }): ReactElement {
  return <NotionImport {...props.notion} teams={props.teams} teamId={props.teamId} onPickTeam={props.onPickTeam} />;
}

function CloseButton(): ReactElement {
  return <button type="button" className="icon-btn" aria-label="Close" onClick={templatesStore.close}><IconClose size={16} /></button>;
}

function DesktopImport({ props }: { props: GalleryProps }): ReactElement {
  return (
    <div className="template-gallery__main">
      <div className="template-gallery__head">
        <p className="template-gallery__about">{IMPORT_TITLE}</p>
        <CloseButton />
      </div>
      <div className="template-gallery__scroll" role="region" aria-label={IMPORT_TITLE}><ImportPanel props={props} /></div>
    </div>
  );
}

function DesktopTemplate({ template, props, retry }: { template: PageTemplate | undefined; props: GalleryProps; retry: () => void }): ReactElement {
  const apply = useApply(props);
  return (
    <div className="template-gallery__main">
      <div className="template-gallery__head">
        <p className="template-gallery__about">{template?.description}</p>
        {template !== undefined && <UseBar template={template} apply={apply} />}
        <CloseButton />
      </div>
      {template === undefined ? <Unready onRetry={retry} /> : (
        // Keyed: another template starts at its top. Focusable, so the arrow keys scroll it.
        <div key={template.id} className="template-gallery__scroll" tabIndex={0} role="region" aria-label={`Preview of ${template.title}`}>
          <TemplatePreview template={template} />
        </div>
      )}
    </div>
  );
}

function DesktopGallery({ props, retry }: { props: GalleryProps; retry: () => void }): ReactElement {
  const templates = useTemplates((s) => s.templates);
  const selectedId = useTemplates((s) => (s.shown?.kind === "template" ? s.shown.id : null));
  const importing = useTemplates((s) => s.shown?.kind === "notion-import");
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, { onEscape: templatesStore.close });
  const shown = templates?.find((template) => template.id === selectedId) ?? templates?.[0];
  return createPortal(
    <div className="template-gallery__backdrop" onMouseDown={(e) => e.target === e.currentTarget && templatesStore.close()}>
      <div ref={dialogRef} className="template-gallery" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="template-gallery__side">
          <h2 id={titleId} className="template-gallery__title">Templates</h2>
          <TemplateList templates={templates ?? []} currentId={importing || shown === undefined ? null : shown.id} />
          <ImportItem />
        </div>
        {importing ? <DesktopImport props={props} /> : <DesktopTemplate template={shown} props={props} retry={retry} />}
      </div>
    </div>,
    document.body,
  );
}

function MobileGallery({ props, retry }: { props: GalleryProps; retry: () => void }): ReactElement {
  const templates = useTemplates((s) => s.templates);
  const selectedId = useTemplates((s) => (s.shown?.kind === "template" ? s.shown.id : null));
  const apply = useApply(props);
  const shown = templates?.find((template) => template.id === selectedId);
  const connected = useConnected();
  const importing = useTemplates((s) => s.shown?.kind === "notion-import");
  return (
    <Sheet open variant="full" title="Templates" onClose={templatesStore.close}>
      {!connected && templates !== null && <p className="template-gallery__offline" role="status">{OFFLINE}</p>}
      {templates === null ? <Unready onRetry={retry} /> : <TemplateList templates={templates} currentId={null} detailed />}
      <ImportItem detailed />
      <Sheet open={importing} variant="full" title={IMPORT_TITLE} onClose={() => templatesStore.show(null)}>
        {importing && <ImportPanel props={props} />}
      </Sheet>
      <Sheet open={shown !== undefined} variant="full" title={shown?.title} onClose={() => templatesStore.show(null)}>
        {shown !== undefined && (
          <div className="template-gallery__phone">
            <TemplatePreview template={shown} />
            <UseBar template={shown} apply={apply} />
          </div>
        )}
      </Sheet>
    </Sheet>
  );
}

/** Ready-made pages to start from: a list, a live preview, and one button that adds the page. */
export function TemplateGallery(props: TemplateGalleryProps): ReactElement {
  const mobile = useIsMobile();
  const [picked, setPicked] = useState<TeamId | null>(null);
  const { account, userId, workspaceId } = props.ctx;
  const load = useCallback(() => void templatesStore.load({ account, userId, workspaceId }), [account, userId, workspaceId]);
  useEffect(load, [load]);
  const gallery: GalleryProps = { ...props, teamId: picked ?? props.defaultTeamId ?? props.teams[0]?.id ?? null, onPickTeam: setPicked };
  return mobile ? <MobileGallery props={gallery} retry={load} /> : <DesktopGallery props={gallery} retry={load} />;
}
