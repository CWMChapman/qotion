// Optimistic page icon write for the page store.
import type { PageId, PageSummary } from "@tn/core/contracts";
import { enqueuePageWrite, overlayPending } from "./pageSettings.ts";
import { errorMessage, setState, type Internals } from "./titleState.ts";

const latestPick = new WeakMap<Internals, number>();

/** Icon writes run one after another, so quick picks never send a stale version. */
export function runSetIcon(internals: Internals, icon: string | null): Promise<void> {
  const seq = (latestPick.get(internals) ?? 0) + 1;
  latestPick.set(internals, seq);
  const { pageId, detail } = internals.state;
  const unwritable = internals.ctx === null || internals.api.patchIcon === undefined;
  if (pageId === null || detail === null || !detail.canEdit || unwritable) return Promise.resolve();
  const prevIcon = detail.page.icon;
  setState(internals, { detail: { ...detail, page: { ...detail.page, icon } }, saving: true, error: null });
  const isLatest = (): boolean => seq === latestPick.get(internals);
  return enqueuePageWrite(internals, () => writeIcon(internals, { pageId, icon, prevIcon, isLatest }));
}
interface IconWrite {
  pageId: PageId;
  icon: string | null;
  prevIcon: string | null;
  isLatest: () => boolean;
}

/** A newer pick stays on screen while its own write waits. */
function adoptIcon(internals: Internals, saved: PageSummary, isLatest: boolean): void {
  const latest = internals.state.detail;
  if (internals.state.pageId !== saved.id || latest === null) return;
  const title = internals.state.draftTitle ?? saved.title;
  const icon = isLatest ? saved.icon : latest.page.icon;
  setState(internals, { saving: false, detail: { ...latest, page: overlayPending(internals, { ...saved, title, icon }) } });
}

async function writeIcon(internals: Internals, { pageId, icon, prevIcon, isLatest }: IconWrite): Promise<void> {
  const { detail } = internals.state;
  const ctx = internals.ctx;
  if (internals.state.pageId !== pageId) return;
  if (detail === null || ctx === null || internals.api.patchIcon === undefined) {
    setState(internals, { saving: false });
    return;
  }
  try {
    const res = await internals.api.patchIcon({
      ctx,
      pageId,
      icon,
      ifMatch: detail.page.version,
      clientMutationId: internals.newId(),
    });
    adoptIcon(internals, res.page, isLatest());
  } catch (err) {
    if (internals.state.pageId !== pageId) return;
    const latest = internals.state.detail;
    const reverted = latest === null ? null : { ...latest, page: { ...latest.page, icon: prevIcon } };
    setState(internals, { saving: false, detail: isLatest() ? reverted : latest, error: errorMessage(err) });
  }
}
