import type { ApplyPageTemplateBody, PageId, PageSummary, PageTemplate, PageTemplateId, TeamId } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import { randomUuid } from "../../common/id/randomUuid.ts";
import { isOfflineFailure } from "../../common/offline/errors.ts";
import { toastStore } from "../../common/ui/index.ts";
import { resolveLocalZone } from "../../common/time/localZone.ts";
import { templatesApi, type TemplatesApi, type TemplatesContext } from "./api.ts";

/** The blank page a template takes the place of. */
export interface ReplacedPage {
  pageId: PageId;
  teamId: TeamId;
  parentPageId: PageId | null;
  /** Read again just before the page is moved to Trash: someone may have typed in it meanwhile. */
  isBlank: () => boolean;
}

/** What the gallery shows beside or over its list. */
export type ShownItem = { kind: "template"; id: PageTemplateId } | { kind: "notion-import" };

export interface TemplatesState {
  open: boolean;
  replaces: ReplacedPage | null;
  /** Kept while closed, so the gallery opens at once; read again on every open for today's sample dates. */
  templates: readonly PageTemplate[] | null;
  loadError: string | null;
  /** Null until the user picks: a phone shows only the list, a desktop the first template. */
  shown: ShownItem | null;
  applying: boolean;
  applyError: string | null;
}

export type Destination = Pick<ApplyPageTemplateBody, "teamId" | "parentPageId" | "afterId">;

export interface AppliedPage {
  page: PageSummary;
  /** The gallery was closed before the answer, so the user is elsewhere by now. */
  late: boolean;
  /** To the server, the page it replaces has nothing in it. */
  blank: boolean;
}

export interface TemplatesStore {
  getState(): TemplatesState;
  subscribe(listener: () => void): () => void;
  open(replaces?: ReplacedPage): void;
  close(): void;
  load(ctx: TemplatesContext): Promise<void>;
  show(item: ShownItem | null): void;
  /** The new page, or null when it was not made (the state or, once closed, a toast says why). */
  apply(ctx: TemplatesContext, templateId: PageTemplateId, to: Destination): Promise<AppliedPage | null>;
}

export interface TemplatesStoreOptions {
  api?: TemplatesApi;
  newId?: () => string;
  zone?: () => string;
}

const INITIAL: TemplatesState = {
  open: false,
  replaces: null,
  templates: null,
  loadError: null,
  shown: null,
  applying: false,
  applyError: null,
};

/** True when the server may have made the page although no answer says so: a retry must repeat the same request. */
const isUnanswered = (error: unknown): boolean => isOfflineFailure(error) || (error instanceof ApiError && error.status >= 500);

function applyFailure(error: unknown): string {
  if (isOfflineFailure(error)) return "Couldn't reach the server. Check your connection and try again.";
  if (error instanceof ApiError && (error.status === 403 || error.status === 404)) return "You can't add a page there. Pick another place.";
  return "Something went wrong. Try again.";
}

const PLACE_GONE: readonly string[] = ["NOT_FOUND", "FORBIDDEN", "INVALID_PARENT"];

/** A blank page that was moved or removed meanwhile cannot be replaced: the user picks a place instead. */
function failedApply(error: unknown, replaces: ReplacedPage | null): Partial<TemplatesState> {
  if (replaces === null || !(error instanceof ApiError) || !PLACE_GONE.includes(error.code)) return { applyError: applyFailure(error) };
  return { replaces: null, applyError: "That page has changed, so it stays as it is. Choose where to add the template." };
}

function loadFailure(error: unknown): string {
  return isOfflineFailure(error) ? "Templates need a connection." : "Couldn't load the templates.";
}

function createState() {
  let state = INITIAL;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    set(patch: Partial<TemplatesState>): void {
      state = { ...state, ...patch };
      for (const listener of [...listeners]) listener();
    },
  };
}

export function createTemplatesStore({ api = templatesApi, newId = randomUuid, zone = resolveLocalZone }: TemplatesStoreOptions = {}): TemplatesStore {
  const { getState, subscribe, set } = createState();
  // The mutation id of an unanswered attempt, and the request it belongs to.
  let attempt: { request: string; id: string } | null = null;
  // Raised on open and close: an answer that arrives later belongs to a gallery the user has left.
  let visit = 0;

  return {
    getState,
    subscribe,
    open(replaces) {
      visit += 1;
      attempt = null;
      set({ ...INITIAL, templates: getState().templates, open: true, replaces: replaces ?? null });
    },
    close() {
      visit += 1;
      attempt = null;
      set({ ...INITIAL, templates: getState().templates });
    },
    async load(ctx) {
      set({ loadError: null });
      try {
        set({ templates: (await api.list(ctx, zone())).templates });
      } catch (error) {
        if (getState().templates === null) set({ loadError: loadFailure(error) });
      }
    },
    show(item) {
      set({ shown: item, applyError: null });
    },
    async apply(ctx, templateId, to) {
      if (getState().applying) return null;
      const body: ApplyPageTemplateBody = { ...to, zone: zone() };
      const request = JSON.stringify([ctx, templateId, body]);
      const id = attempt?.request === request ? attempt.id : newId();
      attempt = { request, id };
      const startedIn = visit;
      set({ applying: true, applyError: null });
      try {
        const { page } = await api.apply(ctx, { templateId, body, clientMutationId: id });
        // Asked while the gallery still says "Adding…": the page opens as soon as it closes.
        const { replaces } = getState();
        const blank = visit === startedIn && replaces !== null && (await api.isEmpty(ctx, replaces.pageId).catch(() => false));
        if (visit !== startedIn) return { page, late: true, blank: false };
        attempt = null;
        set({ applying: false });
        return { page, late: false, blank };
      } catch (error) {
        if (visit !== startedIn) toastStore.show({ message: `Couldn't add the template. ${applyFailure(error)}` });
        else {
          if (!isUnanswered(error)) attempt = null;
          set({ applying: false, ...failedApply(error, getState().replaces) });
        }
        return null;
      }
    },
  };
}

export const templatesStore = createTemplatesStore();

/** Opens the gallery; with `replaces`, the new page takes that blank page's place. */
export const openTemplates = (replaces?: ReplacedPage): void => templatesStore.open(replaces);

export const closeTemplates = (): void => templatesStore.close();
